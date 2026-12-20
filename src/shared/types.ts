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

export type EventCategory = 'team' | 'devices' | 'server'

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

export type ConnectionMode = 'auto' | 'direct' | 'proxy'

export interface Settings {
  activeServerId: string | null
  /** polling intervals in ms */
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
  mapShowDeaths: boolean
  mapFollowSelf: boolean
  /** overlay */
  overlayEnabled: boolean
  overlayOpacity: number
  overlayZoom: number
  overlayClickThrough: boolean
  overlayAlwaysOnTop: boolean
  /** theme accent */
  accent: string
  /** how to reach the server: straight to its IP, through Facepunch's relay, or try direct first */
  connectionMode: ConnectionMode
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
  map: MapMeta | null
  devices: SmartDevice[]
  events: GameEvent[]
  chat: TeamChatMessage[]
  settings: Settings
  deaths: DeathMarker[]
  /** the link goes through Facepunch's relay */
  viaProxy: boolean
  /** saved cameras for the active server */
  cameras: SavedCamera[]
  activeCamera: ActiveCamera | null
  cameraError?: string | null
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
/* Cameras                                                             */
/* ------------------------------------------------------------------ */

export interface SavedCamera {
  serverId: string
  /** the identifier shown in game, for example DOME1 */
  cameraId: string
  name: string
  addedAt: number
}

export interface ActiveCamera {
  cameraId: string
  status: 'connecting' | 'live'
  /** resolution the server sends; Rust Premium cameras send more pixels */
  width: number
  height: number
  canMove: boolean
  canLook: boolean
  canFire: boolean
  isTurret: boolean
}

export interface CameraEntity {
  entityId: number
  kind: 'player' | 'tree'
  name?: string
  distance: number
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

export interface PairingProgress {
  step: 'idle' | 'fcm' | 'expo' | 'steam' | 'register' | 'done' | 'error'
  message: string
}
