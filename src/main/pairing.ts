import { BrowserWindow, ipcMain, session } from 'electron'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import axios from 'axios'
import { v4 as uuidv4 } from 'uuid'
import AndroidFCM from '@liamcottle/push-receiver/src/android/fcm'
import PushReceiverClient from '@liamcottle/push-receiver/src/client'
import type { Credentials, PairingProgress } from '@shared/types'
import { store } from './store'

/**
 * Facepunch's Rust+ companion app FCM identity.
 *
 * NOTE FOR SECRET SCANNERS AND REVIEWERS: `FCM_API_KEY` is a Google API key by
 * format, but it is not a secret and it does not belong to this project. Every
 * Android app embeds its Firebase API key in `google-services.json` inside the
 * APK, so this value is public by construction and can be read out of the
 * official Rust+ client by anyone. Keys of this kind are scoped by package name
 * and signing-certificate fingerprint — `ANDROID_PACKAGE` and
 * `ANDROID_PACKAGE_CERT` below, also public — which is what makes shipping them
 * in a client safe.
 *
 * Together these let Rust++ register as a push recipient for *your own* Steam
 * account, exactly as the official app does. They grant no access to any
 * account, and none of your credentials appear in this file. Your tokens are
 * obtained at runtime and stored only in the app's local data directory.
 *
 * Do not obfuscate these to quiet a scanner — that hides the provenance without
 * changing anything real. Dismiss the alert instead.
 */
const FCM_API_KEY = 'AIzaSyB5y2y-Tzqb4-I4Qnlsh_9naYv_TD8pCvY'
const FCM_PROJECT_ID = 'rust-companion-app'
const FCM_GCM_SENDER_ID = '976529667804'
const FCM_GMS_APP_ID = '1:976529667804:android:d6f1ddeb4403b338fea619'
const ANDROID_PACKAGE = 'com.facepunch.rust.companion'
const ANDROID_PACKAGE_CERT = 'E28D05345FB78A7A1A63D70F4A302DBF426CA5AD'
const EXPO_PROJECT_ID = '49451aca-a822-41e6-ad59-955718d0ff9c'

const RUSTPLUS_LOGIN_URL = 'https://companion-rust.facepunch.com/login'
const RUSTPLUS_REGISTER_URL =
  'https://companion-rust.facepunch.com/api/push/register'

/** Normalised FCM push, decoded from the raw push-receiver envelope. */
export interface RustPlusPush {
  channelId: string
  title: string
  message: string
  body: Record<string, any>
  raw: unknown
}

export class Pairing extends EventEmitter {
  private client: any = null
  private listening = false
  private steamWindow: BrowserWindow | null = null
  private reconnectTimer: NodeJS.Timeout | null = null

  get isListening() {
    return this.listening
  }

  private progress(step: PairingProgress['step'], message: string) {
    this.emit('progress', { step, message } as PairingProgress)
  }

  /* -------------------------------------------------------------- */
  /* Registration                                                    */
  /* -------------------------------------------------------------- */

  /**
   * Full pairing flow, entirely in-app:
   *   1. register a virtual Android device with FCM
   *   2. trade the FCM token for an Expo push token
   *   3. open Facepunch's Steam login in a window and capture the auth token
   *      by emulating the ReactNativeWebView bridge the real app provides
   *   4. register that push token with the Rust companion API
   */
  async register(): Promise<Credentials> {
    this.progress('fcm', 'Registering a virtual device with FCM…')
    const fcmCredentials = await AndroidFCM.register(
      FCM_API_KEY,
      FCM_PROJECT_ID,
      FCM_GCM_SENDER_ID,
      FCM_GMS_APP_ID,
      ANDROID_PACKAGE,
      ANDROID_PACKAGE_CERT
    )

    this.progress('expo', 'Fetching Expo push token…')
    const expoPushToken = await this.getExpoPushToken(fcmCredentials.fcm.token)

    this.progress('steam', 'Waiting for you to sign in with Steam…')
    const auth = await this.linkSteam()

    this.progress('register', 'Registering with the Rust companion API…')
    await axios.post(
      RUSTPLUS_REGISTER_URL,
      {
        AuthToken: auth.token,
        DeviceId: 'rust++',
        PushKind: 3,
        PushToken: expoPushToken
      },
      { timeout: 20_000 }
    )

    const credentials: Credentials = {
      fcm: fcmCredentials,
      expoPushToken,
      rustplusAuthToken: auth.token,
      steamId: auth.steamId,
      issuedAt: Date.now()
    }

    store().credentials = credentials
    this.progress(
      'done',
      'Paired. Open Rust+ in game and pair your server to finish.'
    )
    return credentials
  }

  private async getExpoPushToken(fcmToken: string): Promise<string> {
    const res = await axios.post(
      'https://exp.host/--/api/v2/push/getExpoPushToken',
      {
        type: 'fcm',
        deviceId: uuidv4(),
        development: false,
        appId: ANDROID_PACKAGE,
        deviceToken: fcmToken,
        projectId: EXPO_PROJECT_ID
      },
      { timeout: 20_000 }
    )
    return res.data.data.expoPushToken
  }

  /**
   * The Rust+ login page hands its result to `ReactNativeWebView.postMessage`
   * because the official client is a React Native WebView. We expose the same
   * global from a preload script, so the page talks to us instead.
   */
  private linkSteam(): Promise<{ token: string; steamId: string }> {
    return new Promise((resolve, reject) => {
      if (this.steamWindow) {
        this.steamWindow.destroy()
        this.steamWindow = null
      }

      const partition = 'persist:rustplus-login'
      const ses = session.fromPartition(partition)

      const win = new BrowserWindow({
        width: 820,
        height: 900,
        title: 'Sign in with Steam',
        autoHideMenuBar: true,
        backgroundColor: '#12100f',
        webPreferences: {
          partition,
          preload: path.join(__dirname, '../preload/pair.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false
        }
      })
      this.steamWindow = win

      let settled = false
      const finish = (
        fn: () => void,
        keepOpen = false
      ) => {
        if (settled) return
        settled = true
        ipcMain.removeListener('rustplus:steam-auth', onAuth)
        if (!keepOpen && !win.isDestroyed()) win.destroy()
        this.steamWindow = null
        fn()
      }

      const onAuth = (_e: unknown, payload: string) => {
        try {
          const auth = JSON.parse(payload)
          if (!auth?.Token) throw new Error('No token in Rust+ response')
          finish(() =>
            resolve({
              token: auth.Token,
              steamId: String(auth.SteamId ?? auth.UserId ?? '')
            })
          )
        } catch (err: any) {
          finish(() => reject(new Error(err?.message ?? 'Bad auth payload')))
        }
      }

      ipcMain.on('rustplus:steam-auth', onAuth)

      win.on('closed', () => {
        finish(
          () => reject(new Error('Sign-in window was closed')),
          true
        )
      })

      // Steam opens its login in a new window in some flows; keep it inline.
      win.webContents.setWindowOpenHandler(({ url }) => {
        win.loadURL(url)
        return { action: 'deny' }
      })

      ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))

      win.loadURL(RUSTPLUS_LOGIN_URL).catch((err) => {
        finish(() => reject(err))
      })
    })
  }

  /* -------------------------------------------------------------- */
  /* Listening                                                       */
  /* -------------------------------------------------------------- */

  async startListening() {
    const creds = store().credentials
    if (!creds?.fcm?.gcm) return
    if (this.listening) return

    const { androidId, securityToken } = creds.fcm.gcm
    try {
      this.client = new PushReceiverClient(androidId, securityToken, [])
      this.client.on('ON_DATA_RECEIVED', (data: any) => {
        const push = this.normalise(data)
        if (push) this.emit('push', push)
      })
      this.client.on('connect', () => {
        this.listening = true
        this.emit('listening', true)
      })
      this.client.on('disconnect', () => {
        this.listening = false
        this.emit('listening', false)
        this.scheduleReconnect()
      })
      this.client.on('ON_CONNECT', () => {
        this.listening = true
        this.emit('listening', true)
      })
      await this.client.connect()
      this.listening = true
      this.emit('listening', true)
    } catch (err) {
      console.error('[fcm] connect failed', err)
      this.listening = false
      this.emit('listening', false)
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.startListening().catch(() => {})
    }, 15_000)
  }

  stopListening() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    try {
      this.client?.destroy()
    } catch {
      /* already gone */
    }
    this.client = null
    this.listening = false
    this.emit('listening', false)
  }

  /**
   * push-receiver emits the raw MCS DataMessageStanza, whose `appData` is a
   * repeated `{ key, value }` list. Rust+ puts `title`, `message`, `channelId`
   * and a JSON-encoded `body` in there.
   */
  private normalise(data: any): RustPlusPush | null {
    try {
      const flat: Record<string, string> = {}
      const appData = data?.appData ?? data?.notification?.appData
      if (Array.isArray(appData)) {
        for (const entry of appData) {
          if (entry?.key) flat[entry.key] = entry.value
        }
      } else if (appData && typeof appData === 'object') {
        for (const [k, v] of Object.entries(appData)) {
          if (typeof v === 'string') flat[k] = v
        }
      } else if (data && typeof data === 'object') {
        for (const [k, v] of Object.entries(data)) {
          if (typeof v === 'string') flat[k] = v
        }
      }

      let body: Record<string, any> = {}
      if (flat.body) {
        try {
          body = JSON.parse(flat.body)
        } catch {
          body = { raw: flat.body }
        }
      }

      if (!flat.channelId && !flat.body) {
        console.warn('[fcm] unrecognised push payload', Object.keys(flat))
      }

      return {
        channelId: flat.channelId ?? body?.type ?? 'unknown',
        title: flat.title ?? '',
        message: flat.message ?? '',
        body,
        raw: data
      }
    } catch (err) {
      console.error('[fcm] failed to parse push', err)
      return null
    }
  }
}
