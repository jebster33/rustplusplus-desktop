/**
 * Shared contract between the Electron main process and the renderer.
 * Everything crossing IPC is typed here.
 */

/* ------------------------------------------------------------------ */
/* Credentials & servers                                               */
/* ------------------------------------------------------------------ */

export interface FcmCredentials {
  gcm: { androidId: string; securityToken: string; appId?: string }
  fcm: { token: string; pushSet?: string }
  keys?: { privateKey: string; publicKey: string; authSecret: string }
}

export interface Credentials {
  fcm: FcmCredentials
  expoPushToken: string
  rustplusAuthToken: string
  steamId: string
  issuedAt: number
}

export interface PairedServer {
  /** `${ip}:${port}` — stable identity */
  id: string
  name: string
  desc: string
  img: string
  logo: string
  url: string
  ip: string
  port: string
  playerId: string
  playerToken: string
  pairedAt: number
  /** last known server metadata, cached so the UI has something before connect */
  cache?: ServerInfo
}

/* ------------------------------------------------------------------ */
/* Live server state                                                   */
/* ------------------------------------------------------------------ */

export interface ServerInfo {
  name: string
  headerImage: string
  url: string
  map: string
  mapSize: number
  wipeTime: number
  players: number
  maxPlayers: number
  queuedPlayers: number
  seed: number
  salt: number
  logoImage?: string
  nexus?: string
  camerasEnabled?: boolean
}

export interface GameTime {
  dayLengthMinutes: number
  timeScale: number
  sunrise: number
  sunset: number
  time: number
  /** derived */
  isDay: boolean
  minutesUntilChange: number
}

export interface TeamMember {
  steamId: string
  name: string
  x: number
  y: number
  isOnline: boolean
  isAlive: boolean
  spawnTime: number
  deathTime: number
  /** derived client-side */
  isLeader: boolean
  afkSeconds: number
  isAfk: boolean
}

export interface TeamState {
  leaderSteamId: string
  members: TeamMember[]
}

export interface TeamChatMessage {
  steamId: string
  name: string
  message: string
  color: string
  time: number
}

export interface Monument {
  token: string
  /** friendly display name resolved from token */
  name: string
  x: number
  y: number
}

export interface MapMeta {
  width: number
  height: number
  oceanMargin: number
  monuments: Monument[]
  /** data: URI of the map jpg */
  imageDataUrl: string
  mapSize: number
}

export type MarkerType =
  | 'Player'
  | 'Explosion'
  | 'VendingMachine'
  | 'CH47'
  | 'CargoShip'
  | 'Crate'
  | 'GenericRadius'
  | 'PatrolHelicopter'
  | 'Unknown'

export interface VendingOrder {
  itemId: number
  quantity: number
  currencyId: number
  costPerItem: number
  amountInStock: number
  itemIsBlueprint: boolean
  currencyIsBlueprint: boolean
  itemCondition?: number
  itemConditionMax?: number
}

export interface MapMarker {
  id: number
  type: MarkerType
  x: number
  y: number
  steamId?: string
  name?: string
  rotation?: number
  radius?: number
  outOfStock?: boolean
  sellOrders?: VendingOrder[]
  /** derived: nearest monument name, for crates/heli */
  location?: string
}

/* ------------------------------------------------------------------ */
/* Smart devices                                                       */
/* ------------------------------------------------------------------ */

export type DeviceType = 'switch' | 'alarm' | 'storage'

export interface StorageItem {
  itemId: number
  quantity: number
  itemIsBlueprint: boolean
  name: string
}

export interface SmartDevice {
  entityId: string
  serverId: string
  type: DeviceType
  name: string
  /** user-assigned grouping, e.g. "Main base" */
  group: string
  pairedAt: number
  /** live */
  online: boolean
  value: boolean
  /** storage monitors */
  capacity?: number
  hasProtection?: boolean
  protectionExpiry?: number
  items?: StorageItem[]
  /** alarm options */
  notifyOnTrigger?: boolean
  /** switch options */
  autoDayNight?: 'off' | 'onAtNight' | 'onAtDay'
  x?: number
  y?: number
}

/* ------------------------------------------------------------------ */
/* Events & notifications                                              */
/* ------------------------------------------------------------------ */

export type EventKind =
  | 'cargo.spawn'
  | 'cargo.egress'
  | 'cargo.despawn'
  | 'heli.spawn'
  | 'heli.leave'
  | 'heli.downed'
  | 'ch47.spawn'
  | 'ch47.despawn'
  | 'crate.spawn'
  | 'crate.despawn'
  | 'oilrig.small.triggered'
  | 'oilrig.large.triggered'
  | 'oilrig.small.crate'
  | 'oilrig.large.crate'
  | 'explosion.bradley'
  | 'vending.new'
  | 'vending.restock'
  | 'team.death.self'
  | 'team.death.mate'
  | 'team.login'
  | 'team.logout'
  | 'team.leaderChanged'
  | 'team.joined'
  | 'team.left'
  | 'alarm.triggered'
  | 'device.offline'
  | 'device.online'
  | 'storage.decaying'
  | 'server.connected'
  | 'server.disconnected'
  | 'server.wipe'
  | 'chat.message'
  | 'player.death'

export type EventCategory =
  | 'map'
  | 'oilrig'
  | 'team'
  | 'devices'
  | 'shops'
  | 'server'

export interface GameEvent {
  id: string
  kind: EventKind
  category: EventCategory
  serverId: string
  title: string
  body: string
  /** epoch ms */
  time: number
  /** map coords if the event has a location */
  x?: number
  y?: number
  /** monument / grid label */
  location?: string
  icon: string
  /** hex accent used by the UI */
  color: string
  read: boolean
  /** arbitrary extras (entityId, steamId, ...) */
  meta?: Record<string, unknown>
}

/** Per-event-kind user preference. */
export interface AlertRule {
  enabled: boolean
  /** windows toast */
  desktop: boolean
  /** in-app toast overlay */
  inApp: boolean
  sound: boolean
  /** relay to in-game team chat */
  teamChat: boolean
  /** show a marker/ping on the map */
  mapPing: boolean
}

export type AlertRules = Record<EventKind, AlertRule>

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export interface Settings {
  activeServerId: string | null
  /** polling intervals in ms */
  pollMapMarkers: number
  pollTeam: number
  pollInfo: number
  /** general */
  minimizeToTray: boolean
  launchOnStartup: boolean
  startMinimized: boolean
  masterMute: boolean
  soundVolume: number
  toastDurationMs: number
  deathMarkerDurationMs: number
  /** afk threshold in seconds */
  afkThresholdSeconds: number
  /** map */
  mapShowMonuments: boolean
  mapShowGrid: boolean
  mapShowTeam: boolean
  mapShowEvents: boolean
  mapShowVending: boolean
  mapShowDeaths: boolean
  mapShowRadius: boolean
  mapFollowSelf: boolean
  /** overlay */
  overlayEnabled: boolean
  overlayOpacity: number
  overlayZoom: number
  overlayClickThrough: boolean
  overlayAlwaysOnTop: boolean
  /** theme accent */
  accent: string
  /** cargo egress timer in minutes (server dependent) */
  cargoEgressMinutes: number
  /** locked crate unlock time in minutes */
  crateUnlockMinutes: number
  /** item ids watched in vending machines */
  shopWatchlist: number[]
  alerts: AlertRules
}

/* ------------------------------------------------------------------ */
/* Aggregated snapshot pushed to the renderer                          */
/* ------------------------------------------------------------------ */

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error'

export interface AppState {
  ready: boolean
  hasCredentials: boolean
  steamId: string | null
  fcmListening: boolean
  servers: PairedServer[]
  activeServerId: string | null
  connection: ConnectionStatus
  connectionError: string | null
  info: ServerInfo | null
  time: GameTime | null
  team: TeamState | null
  markers: MapMarker[]
  map: MapMeta | null
  devices: SmartDevice[]
  events: GameEvent[]
  chat: TeamChatMessage[]
  settings: Settings
  /** active timers surfaced on the dashboard */
  timers: ActiveTimer[]
  deaths: DeathMarker[]
}

export interface ActiveTimer {
  id: string
  label: string
  /** epoch ms when it fires */
  endsAt: number
  color: string
  icon: string
}

export interface DeathMarker {
  id: string
  steamId: string
  name: string
  x: number
  y: number
  time: number
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

export interface PairingProgress {
  step: 'idle' | 'fcm' | 'expo' | 'steam' | 'register' | 'done' | 'error'
  message: string
}

export interface Api {
  getState(): Promise<AppState>
  onState(cb: (patch: Partial<AppState>) => void): () => void
  onEvent(cb: (event: GameEvent) => void): () => void
  onPairing(cb: (p: PairingProgress) => void): () => void

  startPairing(): Promise<{ ok: boolean; error?: string }>
  clearCredentials(): Promise<void>
  importCredentials(json: string): Promise<{ ok: boolean; error?: string }>
  exportCredentials(): Promise<string | null>

  selectServer(serverId: string): Promise<void>
  removeServer(serverId: string): Promise<void>
  renameServer(serverId: string, name: string): Promise<void>
  reconnect(): Promise<void>
  addServerManually(input: {
    name: string
    ip: string
    port: string
    playerId: string
    playerToken: string
  }): Promise<{ ok: boolean; error?: string }>

  setSwitch(entityId: string, value: boolean): Promise<void>
  refreshDevice(entityId: string): Promise<void>
  removeDevice(entityId: string): Promise<void>
  updateDevice(entityId: string, patch: Partial<SmartDevice>): Promise<void>

  sendTeamMessage(message: string): Promise<void>
  promoteToLeader(steamId: string): Promise<void>

  updateSettings(patch: Partial<Settings>): Promise<void>
  setAlertRule(kind: EventKind, patch: Partial<AlertRule>): Promise<void>
  bulkSetAlerts(
    kinds: EventKind[],
    patch: Partial<AlertRule>
  ): Promise<void>
  resetAlerts(): Promise<void>

  markEventsRead(): Promise<void>
  clearEvents(): Promise<void>
  testNotification(kind: EventKind): Promise<void>

  windowMinimize(): void
  windowMaximize(): void
  windowClose(): void
  openExternal(url: string): void
}
