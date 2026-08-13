import { contextBridge, ipcRenderer } from 'electron'
import type {
  AlertRule,
  AppState,
  EventKind,
  GameEvent,
  PairingProgress,
  Settings,
  SmartDevice
} from '@shared/types'

function subscribe<T>(channel: string, cb: (payload: T) => void) {
  const handler = (_e: unknown, payload: T) => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api = {
  getState: (): Promise<AppState> => ipcRenderer.invoke('app:getState'),
  onState: (cb: (patch: Partial<AppState>) => void) =>
    subscribe<Partial<AppState>>('app:state', cb),
  onEvent: (cb: (event: GameEvent) => void) =>
    subscribe<GameEvent>('app:event', cb),
  onToast: (cb: (payload: any) => void) => subscribe<any>('app:toast', cb),
  onPairing: (cb: (p: PairingProgress) => void) =>
    subscribe<PairingProgress>('app:pairing', cb),
  onFocusEvent: (cb: (id: string) => void) =>
    subscribe<string>('app:focusEvent', cb),

  startPairing: () => ipcRenderer.invoke('app:startPairing'),
  clearCredentials: () => ipcRenderer.invoke('app:clearCredentials'),
  importCredentials: (json: string) =>
    ipcRenderer.invoke('app:importCredentials', json),
  exportCredentials: () => ipcRenderer.invoke('app:exportCredentials'),

  selectServer: (id: string) => ipcRenderer.invoke('app:selectServer', id),
  removeServer: (id: string) => ipcRenderer.invoke('app:removeServer', id),
  renameServer: (id: string, name: string) =>
    ipcRenderer.invoke('app:renameServer', id, name),
  reconnect: () => ipcRenderer.invoke('app:reconnect'),
  addServerManually: (input: {
    name: string
    ip: string
    port: string
    playerId: string
    playerToken: string
  }) => ipcRenderer.invoke('app:addServerManually', input),

  setSwitch: (entityId: string, value: boolean) =>
    ipcRenderer.invoke('app:setSwitch', entityId, value),
  refreshDevice: (entityId: string) =>
    ipcRenderer.invoke('app:refreshDevice', entityId),
  removeDevice: (entityId: string) =>
    ipcRenderer.invoke('app:removeDevice', entityId),
  updateDevice: (entityId: string, patch: Partial<SmartDevice>) =>
    ipcRenderer.invoke('app:updateDevice', entityId, patch),

  sendTeamMessage: (message: string) =>
    ipcRenderer.invoke('app:sendTeamMessage', message),
  promoteToLeader: (steamId: string) =>
    ipcRenderer.invoke('app:promoteToLeader', steamId),

  updateSettings: (patch: Partial<Settings>) =>
    ipcRenderer.invoke('app:updateSettings', patch),
  setAlertRule: (kind: EventKind, patch: Partial<AlertRule>) =>
    ipcRenderer.invoke('app:setAlertRule', kind, patch),
  bulkSetAlerts: (kinds: EventKind[], patch: Partial<AlertRule>) =>
    ipcRenderer.invoke('app:bulkSetAlerts', kinds, patch),
  resetAlerts: () => ipcRenderer.invoke('app:resetAlerts'),

  markEventsRead: () => ipcRenderer.invoke('app:markEventsRead'),
  clearEvents: () => ipcRenderer.invoke('app:clearEvents'),
  testNotification: (kind: EventKind) =>
    ipcRenderer.invoke('app:testNotification', kind),

  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowMaximize: () => ipcRenderer.send('window:maximize'),
  windowClose: () => ipcRenderer.send('window:close'),
  openExternal: (url: string) => ipcRenderer.send('app:openExternal', url)
}

contextBridge.exposeInMainWorld('api', api)

export type PreloadApi = typeof api
