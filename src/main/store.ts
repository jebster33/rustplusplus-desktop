import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type {
  Credentials,
  PairedServer,
  Settings,
  SmartDevice,
  GameEvent
} from '@shared/types'
import { defaultAlertRules } from '@shared/catalog'

interface Persisted {
  credentials: Credentials | null
  servers: PairedServer[]
  devices: SmartDevice[]
  settings: Settings
  events: GameEvent[]
}

export function defaultSettings(): Settings {
  return {
    activeServerId: null,
    pollMapMarkers: 10_000,
    pollTeam: 5_000,
    pollInfo: 30_000,
    minimizeToTray: true,
    launchOnStartup: false,
    startMinimized: false,
    masterMute: false,
    soundVolume: 0.6,
    toastDurationMs: 8_000,
    deathMarkerDurationMs: 120_000,
    afkThresholdSeconds: 300,
    mapShowMonuments: true,
    mapShowGrid: true,
    mapShowTeam: true,
    mapShowEvents: true,
    mapShowVending: false,
    mapShowDeaths: true,
    mapShowRadius: true,
    mapFollowSelf: false,
    overlayEnabled: false,
    overlayOpacity: 0.85,
    overlayZoom: 2,
    overlayClickThrough: true,
    overlayAlwaysOnTop: true,
    accent: '#cd412b',
    cargoEgressMinutes: 50,
    crateUnlockMinutes: 120,
    shopWatchlist: [],
    alerts: defaultAlertRules()
  }
}

function defaults(): Persisted {
  return {
    credentials: null,
    servers: [],
    devices: [],
    settings: defaultSettings(),
    events: []
  }
}

class Store {
  private file: string
  private data: Persisted
  private writeTimer: NodeJS.Timeout | null = null

  constructor() {
    this.file = path.join(app.getPath('userData'), 'rustpp.json')
    this.data = this.load()
  }

  private load(): Persisted {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      const base = defaults()
      return {
        ...base,
        ...raw,
        settings: {
          ...base.settings,
          ...(raw.settings ?? {}),
          // new event kinds added by an update must still get defaults
          alerts: { ...base.settings.alerts, ...(raw.settings?.alerts ?? {}) }
        }
      }
    } catch {
      return defaults()
    }
  }

  /** Debounced write so hot paths (marker polling) don't hammer the disk. */
  private schedule() {
    if (this.writeTimer) return
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true })
        fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8')
      } catch (err) {
        console.error('[store] write failed', err)
      }
    }, 400)
  }

  flush() {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer)
      this.writeTimer = null
    }
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8')
    } catch (err) {
      console.error('[store] flush failed', err)
    }
  }

  get path() {
    return this.file
  }

  get credentials() {
    return this.data.credentials
  }
  set credentials(v: Credentials | null) {
    this.data.credentials = v
    this.schedule()
  }

  get servers() {
    return this.data.servers
  }
  set servers(v: PairedServer[]) {
    this.data.servers = v
    this.schedule()
  }

  get devices() {
    return this.data.devices
  }
  set devices(v: SmartDevice[]) {
    this.data.devices = v
    this.schedule()
  }

  get settings() {
    return this.data.settings
  }
  set settings(v: Settings) {
    this.data.settings = v
    this.schedule()
  }

  get events() {
    return this.data.events
  }
  set events(v: GameEvent[]) {
    this.data.events = v.slice(0, 300)
    this.schedule()
  }

  upsertServer(server: PairedServer) {
    const idx = this.data.servers.findIndex((s) => s.id === server.id)
    if (idx >= 0) {
      this.data.servers[idx] = { ...this.data.servers[idx], ...server }
    } else {
      this.data.servers.push(server)
    }
    this.schedule()
  }

  upsertDevice(device: SmartDevice) {
    const idx = this.data.devices.findIndex(
      (d) => d.entityId === device.entityId && d.serverId === device.serverId
    )
    if (idx >= 0) {
      this.data.devices[idx] = { ...this.data.devices[idx], ...device }
    } else {
      this.data.devices.push(device)
    }
    this.schedule()
  }

  reset() {
    this.data = defaults()
    this.flush()
  }
}

let instance: Store | null = null
export function store(): Store {
  if (!instance) instance = new Store()
  return instance
}
