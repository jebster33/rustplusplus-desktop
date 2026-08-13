import { app, BrowserWindow, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import type {
  AlertRule,
  AppState,
  ConnectionStatus,
  DeathMarker,
  EventKind,
  GameEvent,
  GameTime,
  MapMarker,
  MapMeta,
  PairedServer,
  ServerInfo,
  Settings,
  SmartDevice,
  TeamChatMessage,
  TeamState
} from '@shared/types'
import { EVENT_BY_KIND, itemName } from '@shared/catalog'
import { store, defaultSettings } from './store'
import { Pairing, type RustPlusPush } from './pairing'
import { ServerConnection } from './rustplus'
import { EventEngine } from './eventEngine'
import { Notifier } from './notifications'

/**
 * Rust+ identifies a paired device by name in the push body, not by a numeric
 * type, so map from the strings Facepunch actually sends.
 */
const ENTITY_TYPE_BY_NAME: Record<string, SmartDevice['type']> = {
  'Smart Switch': 'switch',
  'Smart Alarm': 'alarm',
  'Storage Monitor': 'storage'
}

const ENTITY_TYPE_BY_ID: Record<number, SmartDevice['type']> = {
  1: 'switch',
  2: 'alarm',
  3: 'storage'
}

/** Warn once when a monitored Tool Cupboard drops below this many hours. */
const DECAY_WARNING_HOURS = 6

export class AppController {
  private win: BrowserWindow | null = null
  private pairing = new Pairing()
  private connection: ServerConnection | null = null
  private engine: EventEngine | null = null
  private notifier: Notifier

  private info: ServerInfo | null = null
  private time: GameTime | null = null
  private team: TeamState | null = null
  private markers: MapMarker[] = []
  private map: MapMeta | null = null
  private chat: TeamChatMessage[] = []
  private connection$: ConnectionStatus = 'disconnected'
  private connectionError: string | null = null
  private decayWarned = new Set<string>()
  private deviceRefreshTimer: NodeJS.Timeout | null = null

  constructor() {
    this.notifier = new Notifier(store().settings, {
      teamChat: async (message) => {
        await this.connection?.sendTeamMessage(message)
      },
      focus: () => this.focus()
    })

    this.pairing.on('progress', (p) => this.send('app:pairing', p))
    this.pairing.on('listening', (listening: boolean) =>
      this.patch({ fcmListening: listening })
    )
    this.pairing.on('push', (push: RustPlusPush) => this.onPush(push))
  }

  /* -------------------------------------------------------------- */
  /* Wiring                                                          */
  /* -------------------------------------------------------------- */

  attach(win: BrowserWindow) {
    this.win = win
    this.notifier.setWindow(win)
  }

  focus() {
    if (!this.win) return
    if (this.win.isMinimized()) this.win.restore()
    if (!this.win.isVisible()) this.win.show()
    this.win.focus()
  }

  async start() {
    if (store().credentials) {
      this.pairing.startListening().catch((err) =>
        console.error('[app] fcm listen failed', err)
      )
    }
    const s = store()
    const activeId =
      s.settings.activeServerId &&
      s.servers.some((x) => x.id === s.settings.activeServerId)
        ? s.settings.activeServerId
        : (s.servers[0]?.id ?? null)
    if (activeId) {
      // fall back to the first paired server so the app is never stuck idle
      if (activeId !== s.settings.activeServerId) {
        s.settings = { ...s.settings, activeServerId: activeId }
        this.patch({ activeServerId: activeId, settings: s.settings })
      }
      this.connectTo(activeId)
    }
    this.patch({ ready: true })
  }

  private send(channel: string, payload: unknown) {
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send(channel, payload)
    }
  }

  private patch(patch: Partial<AppState>) {
    this.send('app:state', patch)
  }

  state(): AppState {
    const s = store()
    return {
      ready: true,
      hasCredentials: !!s.credentials,
      steamId: s.credentials?.steamId ?? null,
      fcmListening: this.pairing.isListening,
      servers: s.servers,
      activeServerId: s.settings.activeServerId,
      connection: this.connection$,
      connectionError: this.connectionError,
      info: this.info,
      time: this.time,
      team: this.team,
      markers: this.markers,
      map: this.map,
      devices: s.devices.filter(
        (d) => d.serverId === s.settings.activeServerId
      ),
      events: s.events,
      chat: this.chat,
      settings: s.settings,
      timers: this.engine?.timers ?? [],
      deaths: this.engine?.deathMarkers ?? []
    }
  }

  /* -------------------------------------------------------------- */
  /* Pairing / credentials                                           */
  /* -------------------------------------------------------------- */

  async startPairing() {
    try {
      await this.pairing.register()
      await this.pairing.startListening()
      this.patch({
        hasCredentials: true,
        steamId: store().credentials?.steamId ?? null
      })
      return { ok: true }
    } catch (err: any) {
      const message = err?.message ?? String(err)
      this.send('app:pairing', { step: 'error', message })
      return { ok: false, error: message }
    }
  }

  clearCredentials() {
    this.pairing.stopListening()
    store().credentials = null
    this.patch({ hasCredentials: false, steamId: null, fcmListening: false })
  }

  async importCredentials(json: string) {
    try {
      const parsed = JSON.parse(json)
      const fcm = parsed.fcm_credentials ?? parsed.fcm
      if (!fcm?.gcm?.androidId || !fcm?.gcm?.securityToken) {
        throw new Error('Missing gcm.androidId / gcm.securityToken')
      }
      store().credentials = {
        fcm,
        expoPushToken: parsed.expo_push_token ?? parsed.expoPushToken ?? '',
        rustplusAuthToken:
          parsed.rustplus_auth_token ?? parsed.rustplusAuthToken ?? '',
        steamId: String(parsed.steamId ?? parsed.SteamId ?? ''),
        issuedAt: Date.now()
      }
      this.pairing.stopListening()
      await this.pairing.startListening()
      this.patch({
        hasCredentials: true,
        steamId: store().credentials?.steamId ?? null
      })
      return { ok: true }
    } catch (err: any) {
      return { ok: false, error: err?.message ?? String(err) }
    }
  }

  exportCredentials(): string | null {
    const c = store().credentials
    if (!c) return null
    return JSON.stringify(
      {
        fcm_credentials: c.fcm,
        expo_push_token: c.expoPushToken,
        rustplus_auth_token: c.rustplusAuthToken,
        steamId: c.steamId
      },
      null,
      2
    )
  }

  /* -------------------------------------------------------------- */
  /* Push handling                                                   */
  /* -------------------------------------------------------------- */

  /**
   * Rust+ pushes are dispatched on `channelId` first, then the body `type`.
   * Channels seen in the wild: pairing, alarm, player, team, news.
   */
  private onPush(push: RustPlusPush) {
    const body = push.body ?? {}

    switch (push.channelId) {
      case 'pairing':
        if (body.type === 'server') this.onServerPairing(body)
        else if (body.type === 'entity') this.onEntityPairing(body)
        break

      case 'alarm':
        // body.type is 'alarm' for real Smart Alarms; third-party raid-alarm
        // plugins push on the same channel without a type.
        this.onAlarm(push, body)
        break

      case 'player':
        if (body.type === 'death') {
          this.emitEvent('player.death', {
            title: push.title || 'You died',
            body:
              push.message ||
              `${body.targetName ?? 'You'} died on ${
                this.info?.name ?? 'the server'
              }.`,
            meta: { steamId: body.targetId }
          })
        }
        break

      case 'team':
        // teammate connect/disconnect is already derived from team polling,
        // which also gives us position — ignore the push to avoid duplicates.
        break

      default:
        // Fall back to the body type so an unexpected channel still routes.
        if (body.type === 'server') this.onServerPairing(body)
        else if (body.type === 'entity') this.onEntityPairing(body)
        else if (body.type === 'alarm') this.onAlarm(push, body)
        break
    }
  }

  private onServerPairing(body: any) {
    const id = `${body.ip}:${body.port}`
    const existing = store().servers.find((s) => s.id === id)
    const server: PairedServer = {
      id,
      name: body.name ?? id,
      desc: body.desc ?? '',
      img: body.img ?? '',
      logo: body.logo ?? '',
      url: body.url ?? '',
      ip: String(body.ip),
      port: String(body.port),
      playerId: String(body.playerId),
      playerToken: String(body.playerToken),
      pairedAt: Date.now(),
      cache: existing?.cache
    }
    store().upsertServer(server)
    this.patch({ servers: store().servers })
    this.emitEvent('server.connected', {
      title: existing ? 'Server re-paired' : 'Server paired',
      body: `${server.name} is ready in Rust++.`
    })
    if (!store().settings.activeServerId) this.selectServer(id)
  }

  private onEntityPairing(body: any) {
    const serverId = `${body.ip}:${body.port}`
    // `entityName` carries the device kind ("Smart Switch"), not a user label.
    const type =
      ENTITY_TYPE_BY_NAME[String(body.entityName)] ??
      ENTITY_TYPE_BY_ID[Number(body.entityType)] ??
      'switch'
    const entityId = String(body.entityId)
    const existing = store().devices.find(
      (d) => d.entityId === entityId && d.serverId === serverId
    )
    const device: SmartDevice = {
      entityId,
      serverId,
      type,
      name: existing?.name || `${body.entityName || type} ${entityId}`,
      group: existing?.group ?? 'Ungrouped',
      pairedAt: existing?.pairedAt ?? Date.now(),
      online: existing?.online ?? false,
      value: existing?.value ?? false,
      notifyOnTrigger: existing?.notifyOnTrigger ?? true,
      autoDayNight: existing?.autoDayNight ?? 'off'
    }
    store().upsertDevice(device)
    this.pushDevices()
    this.emitEvent('device.online', {
      title: `${device.name} paired`,
      body: `Smart ${type} added to Rust++.`,
      meta: { entityId }
    })
    if (serverId === store().settings.activeServerId) {
      this.refreshDevice(entityId).catch(() => {})
    }
  }

  private onAlarm(push: RustPlusPush, body: any) {
    const serverId = `${body.ip}:${body.port}`
    const device = store().devices.find(
      (d) =>
        d.serverId === serverId &&
        d.type === 'alarm' &&
        (body.entityId
          ? d.entityId === String(body.entityId)
          : d.name === push.title)
    )
    if (device && device.notifyOnTrigger === false) return
    this.emitEvent('alarm.triggered', {
      title: push.title || 'Smart Alarm',
      body: push.message || 'A Smart Alarm was triggered.',
      meta: { serverId }
    })
  }

  /* -------------------------------------------------------------- */
  /* Server connection                                               */
  /* -------------------------------------------------------------- */

  selectServer(serverId: string) {
    const settings = { ...store().settings, activeServerId: serverId }
    store().settings = settings
    this.notifier.updateSettings(settings)
    this.connectTo(serverId)
    this.patch({ activeServerId: serverId, settings })
  }

  private connectTo(serverId: string) {
    this.connection?.disconnect()
    this.connection = null
    this.info = null
    this.time = null
    this.team = null
    this.markers = []
    this.map = null
    this.chat = []
    if (this.deviceRefreshTimer) {
      clearInterval(this.deviceRefreshTimer)
      this.deviceRefreshTimer = null
    }

    const server = store().servers.find((s) => s.id === serverId)
    if (!server) return

    const settings = store().settings
    const engine = new EventEngine(serverId, settings)
    engine.setSelf(server.playerId)
    engine.on('event', (event: GameEvent) => this.recordEvent(event))
    this.engine = engine

    const conn = new ServerConnection(server, {
      markers: settings.pollMapMarkers,
      team: settings.pollTeam,
      info: settings.pollInfo
    })
    this.connection = conn

    conn.on('status', (status: ConnectionStatus, error: string | null) => {
      const was = this.connection$
      this.connection$ = status
      this.connectionError = error
      this.patch({ connection: status, connectionError: error })
      if (status === 'connected' && was !== 'connected') {
        this.emitEvent('server.connected', {
          title: 'Connected',
          body: `Connected to ${server.name}.`
        })
        this.onConnected()
      }
      if (status !== 'connected' && was === 'connected') {
        this.emitEvent('server.disconnected', {
          title: 'Connection lost',
          body: `Lost the Rust+ connection to ${server.name}. Retrying…`
        })
      }
    })

    conn.on('info', (info: ServerInfo) => {
      this.info = info
      engine.setInfo(info)
      const s = store().servers.find((x) => x.id === serverId)
      if (s) store().upsertServer({ ...s, name: info.name || s.name, cache: info })
      this.patch({ info, servers: store().servers })
    })

    conn.on('time', (time: GameTime) => {
      this.time = time
      this.patch({ time })
      this.applyAutoDayNight(time)
    })

    conn.on('team', (team: TeamState) => {
      this.team = engine.ingestTeam(team)
      this.patch({ team: this.team, deaths: engine.deathMarkers })
    })

    conn.on('map', (map: MapMeta) => {
      map.mapSize = this.info?.mapSize ?? map.mapSize
      this.map = map
      engine.setMap(map)
      this.patch({ map })
    })

    conn.on('markers', (markers: MapMarker[]) => {
      engine.ingestMarkers(markers)
      this.markers = markers
      this.patch({ markers, timers: engine.timers })
    })

    conn.on('chat', (message: TeamChatMessage) => {
      this.chat = [...this.chat.slice(-199), message]
      this.patch({ chat: this.chat })
      if (message.steamId !== server.playerId) {
        this.emitEvent('chat.message', {
          title: message.name,
          body: message.message,
          meta: { steamId: message.steamId }
        })
      }
    })

    conn.on('entity', ({ entityId, payload }) => {
      this.applyEntityPayload(entityId, payload)
    })

    conn.connect()
  }

  private async onConnected() {
    try {
      this.chat = await this.connection!.getTeamChat()
      this.patch({ chat: this.chat })
    } catch {
      /* team chat is optional */
    }
    await this.refreshAllDevices()
    if (this.deviceRefreshTimer) clearInterval(this.deviceRefreshTimer)
    this.deviceRefreshTimer = setInterval(
      () => this.refreshAllDevices().catch(() => {}),
      120_000
    )
  }

  reconnect() {
    const id = store().settings.activeServerId
    if (id) this.connectTo(id)
  }

  addServerManually(input: {
    name: string
    ip: string
    port: string
    playerId: string
    playerToken: string
  }) {
    if (!input.ip || !input.port || !input.playerId || !input.playerToken) {
      return { ok: false, error: 'All fields are required' }
    }
    const id = `${input.ip}:${input.port}`
    store().upsertServer({
      id,
      name: input.name || id,
      desc: '',
      img: '',
      logo: '',
      url: '',
      ip: input.ip,
      port: input.port,
      playerId: input.playerId,
      playerToken: input.playerToken,
      pairedAt: Date.now()
    })
    this.patch({ servers: store().servers })
    this.selectServer(id)
    return { ok: true }
  }

  removeServer(serverId: string) {
    store().servers = store().servers.filter((s) => s.id !== serverId)
    store().devices = store().devices.filter((d) => d.serverId !== serverId)
    if (store().settings.activeServerId === serverId) {
      this.connection?.disconnect()
      this.connection = null
      const next = store().servers[0]?.id ?? null
      const settings = { ...store().settings, activeServerId: next }
      store().settings = settings
      if (next) this.connectTo(next)
      this.patch({ activeServerId: next, settings })
    }
    this.patch({ servers: store().servers, devices: this.activeDevices() })
  }

  renameServer(serverId: string, name: string) {
    const s = store().servers.find((x) => x.id === serverId)
    if (!s) return
    store().upsertServer({ ...s, name })
    this.patch({ servers: store().servers })
  }

  /* -------------------------------------------------------------- */
  /* Devices                                                         */
  /* -------------------------------------------------------------- */

  private activeDevices() {
    return store().devices.filter(
      (d) => d.serverId === store().settings.activeServerId
    )
  }

  private pushDevices() {
    this.patch({ devices: this.activeDevices() })
  }

  private async refreshAllDevices() {
    for (const device of this.activeDevices()) {
      // refreshDevice handles its own failures (that is how offline is detected)
      await this.refreshDevice(device.entityId)
      // stay well inside the 3 tokens/second player budget
      await delay(400)
    }
  }

  async refreshDevice(entityId: string) {
    if (!this.connection) return
    try {
      const info = await this.connection.getEntityInfo(entityId)
      this.applyEntityPayload(entityId, info?.payload ?? info, true)
    } catch (err) {
      // A destroyed or unpowered entity makes the request fail outright —
      // that, not the shape of the payload, is what "offline" means.
      this.markDeviceOffline(entityId)
    }
  }

  private markDeviceOffline(entityId: string) {
    const serverId = store().settings.activeServerId
    const device = store().devices.find(
      (d) => d.entityId === entityId && d.serverId === serverId
    )
    if (!device || !device.online) return
    store().upsertDevice({ ...device, online: false })
    this.pushDevices()
    this.emitEvent('device.offline', {
      title: `${device.name} offline`,
      body: 'The smart device is unreachable — destroyed, unpowered or out of range.',
      meta: { entityId }
    })
  }

  private applyEntityPayload(
    entityId: string,
    payload: any,
    online = true
  ) {
    if (!payload) return
    const serverId = store().settings.activeServerId
    const device = store().devices.find(
      (d) => d.entityId === entityId && d.serverId === serverId
    )
    if (!device) return

    const wasOnline = device.online
    const next: SmartDevice = {
      ...device,
      online,
      value: !!payload.value,
      capacity: payload.capacity !== undefined ? Number(payload.capacity) : device.capacity,
      hasProtection:
        payload.hasProtection !== undefined
          ? !!payload.hasProtection
          : device.hasProtection,
      protectionExpiry:
        payload.protectionExpiry !== undefined
          ? Number(payload.protectionExpiry)
          : device.protectionExpiry,
      items: payload.items
        ? payload.items.map((i: any) => ({
            itemId: Number(i.itemId),
            quantity: Number(i.quantity ?? 0),
            itemIsBlueprint: !!i.itemIsBlueprint,
            name: itemName(Number(i.itemId))
          }))
        : device.items
    }
    store().upsertDevice(next)
    this.pushDevices()

    if (!wasOnline && next.online) {
      this.emitEvent('device.online', {
        title: `${next.name} online`,
        body: 'The smart device is reachable again.',
        meta: { entityId }
      })
    }

    if (next.type === 'storage' && next.protectionExpiry) {
      const secondsLeft = next.protectionExpiry - Math.floor(Date.now() / 1000)
      const key = `${serverId}:${entityId}`
      if (secondsLeft > 0 && secondsLeft < DECAY_WARNING_HOURS * 3600) {
        if (!this.decayWarned.has(key)) {
          this.decayWarned.add(key)
          this.emitEvent('storage.decaying', {
            title: `${next.name} upkeep low`,
            body: `Upkeep runs out in ${formatDuration(secondsLeft * 1000)}.`,
            meta: { entityId }
          })
        }
      } else {
        this.decayWarned.delete(key)
      }
    }
  }

  async setSwitch(entityId: string, value: boolean) {
    if (!this.connection) return { ok: false, error: 'Not connected' }
    try {
      await this.connection.setEntityValue(entityId, value)
    } catch (err: any) {
      this.markDeviceOffline(entityId)
      return { ok: false, error: err?.message ?? 'Could not reach the device' }
    }
    const serverId = store().settings.activeServerId
    const device = store().devices.find(
      (d) => d.entityId === entityId && d.serverId === serverId
    )
    if (device) {
      store().upsertDevice({ ...device, value, online: true })
      this.pushDevices()
    }
    return { ok: true }
  }

  updateDevice(entityId: string, patch: Partial<SmartDevice>) {
    const serverId = store().settings.activeServerId
    const device = store().devices.find(
      (d) => d.entityId === entityId && d.serverId === serverId
    )
    if (!device) return
    store().upsertDevice({ ...device, ...patch })
    this.pushDevices()
  }

  removeDevice(entityId: string) {
    const serverId = store().settings.activeServerId
    store().devices = store().devices.filter(
      (d) => !(d.entityId === entityId && d.serverId === serverId)
    )
    this.pushDevices()
  }

  /** Drives switches configured to follow the in-game day/night cycle. */
  private lastDayState: boolean | null = null
  private applyAutoDayNight(time: GameTime) {
    if (this.lastDayState === null) {
      this.lastDayState = time.isDay
      return
    }
    if (this.lastDayState === time.isDay) return
    this.lastDayState = time.isDay
    for (const device of this.activeDevices()) {
      if (device.type !== 'switch') continue
      if (device.autoDayNight === 'onAtNight') {
        this.setSwitch(device.entityId, !time.isDay).catch(() => {})
      } else if (device.autoDayNight === 'onAtDay') {
        this.setSwitch(device.entityId, time.isDay).catch(() => {})
      }
    }
  }

  /* -------------------------------------------------------------- */
  /* Chat / team                                                     */
  /* -------------------------------------------------------------- */

  async sendTeamMessage(message: string) {
    await this.connection?.sendTeamMessage(message)
  }

  async promoteToLeader(steamId: string) {
    await this.connection?.promoteToLeader(steamId)
  }

  /* -------------------------------------------------------------- */
  /* Events & settings                                               */
  /* -------------------------------------------------------------- */

  private recordEvent(event: GameEvent) {
    store().events = [event, ...store().events]
    this.send('app:event', event)
    this.patch({ events: store().events })
    this.notifier.dispatch(event)
  }

  private emitEvent(
    kind: EventKind,
    opts: {
      title: string
      body: string
      location?: string
      meta?: Record<string, unknown>
    }
  ) {
    const def = EVENT_BY_KIND[kind]
    if (!def) return
    this.recordEvent({
      id: randomUUID(),
      kind,
      category: def.category,
      serverId: store().settings.activeServerId ?? '',
      title: opts.title,
      body: opts.body,
      time: Date.now(),
      location: opts.location,
      icon: def.icon,
      color: def.color,
      read: false,
      meta: opts.meta
    })
  }

  updateSettings(patch: Partial<Settings>) {
    const previous = store().settings
    const settings = { ...previous, ...patch }
    store().settings = settings
    this.notifier.updateSettings(settings)
    this.engine?.updateSettings(settings)

    // "Launch on startup" has to be pushed to Windows, not just remembered
    if (
      patch.launchOnStartup !== undefined &&
      patch.launchOnStartup !== previous.launchOnStartup
    ) {
      app.setLoginItemSettings({
        openAtLogin: settings.launchOnStartup,
        openAsHidden: settings.startMinimized
      })
    }

    this.patch({ settings })
  }

  setAlertRule(kind: EventKind, patch: Partial<AlertRule>) {
    const settings = store().settings
    const alerts = {
      ...settings.alerts,
      [kind]: { ...settings.alerts[kind], ...patch }
    }
    this.updateSettings({ alerts })
  }

  bulkSetAlerts(kinds: EventKind[], patch: Partial<AlertRule>) {
    const settings = store().settings
    const alerts = { ...settings.alerts }
    for (const kind of kinds) {
      alerts[kind] = { ...alerts[kind], ...patch }
    }
    this.updateSettings({ alerts })
  }

  resetAlerts() {
    this.updateSettings({ alerts: defaultSettings().alerts })
  }

  markEventsRead() {
    store().events = store().events.map((e) => ({ ...e, read: true }))
    this.patch({ events: store().events })
  }

  clearEvents() {
    store().events = []
    this.patch({ events: [] })
  }

  testNotification(kind: EventKind) {
    const def = EVENT_BY_KIND[kind]
    if (!def) return
    this.notifier.dispatch(
      {
        id: randomUUID(),
        kind,
        category: def.category,
        serverId: store().settings.activeServerId ?? '',
        title: `${def.label} (test)`,
        body: def.description,
        time: Date.now(),
        icon: def.icon,
        color: def.color,
        read: true
      },
      { force: true }
    )
  }

  openExternal(url: string) {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
  }

  shutdown() {
    this.connection?.disconnect()
    this.pairing.stopListening()
    if (this.deviceRefreshTimer) clearInterval(this.deviceRefreshTimer)
    store().flush()
  }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function formatDuration(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

export type { DeathMarker }
