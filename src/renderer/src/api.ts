/**
 * The bridge to the Rust side. Same surface the Electron preload exposed,
 * now over Tauri commands and events.
 */
import { Channel, invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type {
  AlertRule,
  AppState,
  CameraEntity,
  EventKind,
  GameEvent,
  PairingProgress,
  Settings,
  SmartDevice
} from '@shared/types'

export interface OpResult {
  ok: boolean
  error?: string
}

export interface ToastPayload {
  event: GameEvent
  show: boolean
  sound: boolean
  volume: number
  durationMs: number
}

export interface CameraFrame {
  width: number
  height: number
  rgba: Uint8ClampedArray<ArrayBuffer>
}

/** Subscribes to a backend event and returns a function that unsubscribes. */
function subscribe<T>(name: string, cb: (payload: T) => void): () => void {
  let off: UnlistenFn | null = null
  let cancelled = false
  listen<T>(name, (e) => cb(e.payload)).then((fn) => {
    if (cancelled) fn()
    else off = fn
  })
  return () => {
    cancelled = true
    off?.()
  }
}

export type DevicePatch = Pick<
  Partial<SmartDevice>,
  'name' | 'group' | 'notifyOnTrigger' | 'autoDayNight'
>

export const api = {
  getState: () => invoke<AppState>('get_state'),
  onState: (cb: (patch: Partial<AppState>) => void) => subscribe('app:state', cb),
  onEvent: (cb: (event: GameEvent) => void) => subscribe('app:event', cb),
  onToast: (cb: (payload: ToastPayload) => void) => subscribe('app:toast', cb),
  onPairing: (cb: (p: PairingProgress) => void) => subscribe('app:pairing', cb),
  onCameraEntities: (cb: (entities: CameraEntity[]) => void) =>
    subscribe('app:cameraEntities', cb),

  startPairing: () => invoke<OpResult>('start_pairing'),
  clearCredentials: () => invoke<void>('clear_credentials'),
  importCredentials: (json: string) => invoke<OpResult>('import_credentials', { json }),
  exportCredentials: () => invoke<string | null>('export_credentials'),

  selectServer: (id: string) => invoke<OpResult>('select_server', { id }),
  removeServer: (id: string) => invoke<void>('remove_server', { id }),
  renameServer: (id: string, name: string) => invoke<void>('rename_server', { id, name }),
  reconnect: () => invoke<void>('reconnect'),
  refreshMap: () => invoke<void>('refresh_map'),
  addServerManually: (input: {
    name: string
    ip: string
    port: string
    playerId: string
    playerToken: string
  }) => invoke<OpResult>('add_server_manually', { input }),

  setSwitch: (entityId: string, value: boolean) =>
    invoke<OpResult>('set_switch', { entityId, value }),
  refreshDevice: (entityId: string) => invoke<void>('refresh_device', { entityId }),
  removeDevice: (entityId: string) => invoke<void>('remove_device', { entityId }),
  updateDevice: (entityId: string, patch: DevicePatch) =>
    invoke<void>('update_device', { entityId, patch }),

  sendTeamMessage: (message: string) => invoke<OpResult>('send_team_message', { message }),
  promoteToLeader: (steamId: string) => invoke<OpResult>('promote_to_leader', { steamId }),

  updateSettings: (patch: Partial<Settings>) => invoke<Settings>('update_settings', { patch }),
  setAlertRule: (kind: EventKind, patch: Partial<AlertRule>) =>
    invoke<Settings>('set_alert_rule', { kind, patch }),
  bulkSetAlerts: (kinds: EventKind[], patch: Partial<AlertRule>) =>
    invoke<Settings>('bulk_set_alerts', { kinds, patch }),
  resetAlerts: () => invoke<Settings>('reset_alerts'),

  markEventsRead: () => invoke<void>('mark_events_read'),
  clearEvents: () => invoke<void>('clear_events'),
  testNotification: (kind: EventKind) => invoke<void>('test_notification', { kind }),

  saveCamera: (cameraId: string, name: string) =>
    invoke<OpResult>('save_camera', { cameraId, name }),
  removeCamera: (cameraId: string) => invoke<void>('remove_camera', { cameraId }),
  /** Frames arrive on `onFrame` until closeCamera or another openCamera. */
  openCamera: (cameraId: string, onFrame: (frame: CameraFrame) => void) => {
    const channel = new Channel<ArrayBuffer>()
    channel.onmessage = (buf) => {
      // Raw channel bodies arrive as an ArrayBuffer; fall back to copying a number[].
      const bytes: ArrayBuffer =
        buf instanceof ArrayBuffer ? buf : new Uint8Array(buf as unknown as number[]).buffer
      if (bytes.byteLength < 8) return
      const head = new DataView(bytes, 0, 8)
      const width = head.getUint32(0, true)
      const height = head.getUint32(4, true)
      onFrame({ width, height, rgba: new Uint8ClampedArray(bytes, 8) })
    }
    return invoke<OpResult>('open_camera', { cameraId, onFrame: channel })
  },
  closeCamera: () => invoke<void>('close_camera'),
  cameraInput: (buttons: number, dx: number, dy: number) =>
    invoke<void>('camera_input', { buttons, dx, dy }),

  windowMinimize: () => void invoke('window_minimize'),
  windowMaximize: () => void invoke('window_maximize'),
  windowClose: () => void invoke('window_close'),
  openExternal: (url: string) => void invoke('open_external', { url })
}

export type Api = typeof api
