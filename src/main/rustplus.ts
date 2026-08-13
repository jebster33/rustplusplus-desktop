import { EventEmitter } from 'node:events'
import RustPlus from '@liamcottle/rustplus.js'
import type {
  ConnectionStatus,
  GameTime,
  MapMarker,
  MapMeta,
  Monument,
  PairedServer,
  ServerInfo,
  TeamChatMessage,
  TeamState
} from '@shared/types'
import { monumentName } from '@shared/catalog'

/**
 * `defaults: true` matters: the schema is proto2 and `AppEntityPayload.value`
 * is optional, so a Smart Switch that is OFF omits the field entirely on the
 * wire. Without defaults we could not tell "off" from "no data".
 */
const toObjectOpts = {
  longs: String,
  enums: String,
  bytes: String,
  defaults: true,
  arrays: true,
  objects: true
} as const

/**
 * Wraps a single Rust+ websocket session: connection lifecycle, polling,
 * broadcast handling and a promise-based request helper.
 *
 * Facepunch rate-limits per player (25 token bucket, 3/s refill), so polling
 * intervals are deliberately conservative and the expensive map request
 * (5 tokens) is only made once per connection.
 */
export class ServerConnection extends EventEmitter {
  readonly server: PairedServer
  private rp: any = null
  private status: ConnectionStatus = 'disconnected'
  private timers: NodeJS.Timeout[] = []
  private reconnectTimer: NodeJS.Timeout | null = null
  private reconnectAttempts = 0
  private closedByUser = false
  private intervals: { markers: number; team: number; info: number }

  constructor(
    server: PairedServer,
    intervals: { markers: number; team: number; info: number }
  ) {
    super()
    this.server = server
    this.intervals = intervals
  }

  get connectionStatus() {
    return this.status
  }

  private setStatus(status: ConnectionStatus, error?: string) {
    if (this.status === status && !error) return
    this.status = status
    this.emit('status', status, error ?? null)
  }

  /* -------------------------------------------------------------- */
  /* Lifecycle                                                       */
  /* -------------------------------------------------------------- */

  connect() {
    this.closedByUser = false
    this.teardownTimers()
    this.setStatus('connecting')

    const rp = new RustPlus(
      this.server.ip,
      this.server.port,
      this.server.playerId,
      this.server.playerToken
    )
    this.rp = rp

    rp.on('connected', () => {
      this.reconnectAttempts = 0
      this.setStatus('connected')
      this.bootstrap().catch((err) =>
        console.error('[rustplus] bootstrap failed', err)
      )
    })

    rp.on('disconnected', () => {
      this.teardownTimers()
      if (this.closedByUser) {
        this.setStatus('disconnected')
        return
      }
      this.setStatus('disconnected')
      this.scheduleReconnect()
    })

    rp.on('error', (err: any) => {
      this.setStatus('error', err?.message ?? String(err))
    })

    rp.on('message', (message: any) => this.onBroadcast(message))

    rp.connect()
  }

  disconnect() {
    this.closedByUser = true
    this.teardownTimers()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    try {
      this.rp?.disconnect()
    } catch {
      /* already closed */
    }
    this.rp = null
    this.setStatus('disconnected')
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.closedByUser) return
    this.reconnectAttempts += 1
    const delay = Math.min(30_000, 2_000 * 2 ** (this.reconnectAttempts - 1))
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }

  private teardownTimers() {
    this.timers.forEach(clearInterval)
    this.timers = []
  }

  /* -------------------------------------------------------------- */
  /* Requests                                                        */
  /* -------------------------------------------------------------- */

  /**
   * Converts a decoded protobuf message to a plain object.
   *
   * Uses the message's own reflected type rather than a fixed one: broadcasts
   * arrive as `AppMessage`, while `sendRequestAsync` resolves an `AppResponse`.
   * Running one through the other's `toObject` silently yields an empty object.
   */
  private plain(message: any) {
    const type = message?.$type
    if (type?.toObject) return type.toObject(message, toObjectOpts as any)
    if (this.rp?.AppMessage) {
      return this.rp.AppMessage.toObject(message, toObjectOpts as any)
    }
    return message
  }

  async request(payload: Record<string, unknown>, timeout = 15_000) {
    if (!this.rp || !this.rp.isConnected()) {
      throw new Error('Not connected')
    }
    // rustplus.js resolves with the AppResponse and rejects with a raw
    // AppError protobuf, which is not an Error instance.
    let message: any
    try {
      message = await this.rp.sendRequestAsync(payload, timeout)
    } catch (err: any) {
      throw new Error(err?.error ?? err?.message ?? 'Rust+ request failed')
    }
    const response = this.plain(message)
    if (response?.error) {
      throw new Error(response.error.error ?? 'Rust+ request failed')
    }
    return response
  }

  /* -------------------------------------------------------------- */
  /* Bootstrap + polling                                             */
  /* -------------------------------------------------------------- */

  private async bootstrap() {
    await this.pollInfo()
    await this.pollTime()
    await this.pollTeam()
    await this.fetchMap()
    await this.pollMarkers()

    this.timers.push(
      setInterval(() => this.pollMarkers().catch(noop), this.intervals.markers)
    )
    this.timers.push(
      setInterval(() => this.pollTeam().catch(noop), this.intervals.team)
    )
    this.timers.push(
      setInterval(() => this.pollInfo().catch(noop), this.intervals.info)
    )
    this.timers.push(
      setInterval(() => this.pollTime().catch(noop), 60_000)
    )
  }

  async pollInfo() {
    const res = await this.request({ getInfo: {} })
    const i = res.info
    if (!i) return
    const info: ServerInfo = {
      name: i.name ?? this.server.name,
      headerImage: i.headerImage ?? '',
      url: i.url ?? '',
      map: i.map ?? '',
      mapSize: Number(i.mapSize ?? 0),
      wipeTime: Number(i.wipeTime ?? 0),
      players: Number(i.players ?? 0),
      maxPlayers: Number(i.maxPlayers ?? 0),
      queuedPlayers: Number(i.queuedPlayers ?? 0),
      seed: Number(i.seed ?? 0),
      salt: Number(i.salt ?? 0),
      logoImage: i.logoImage,
      nexus: i.nexus,
      camerasEnabled: !!i.camerasEnabled
    }
    this.emit('info', info)
    return info
  }

  async pollTime() {
    const res = await this.request({ getTime: {} })
    const t = res.time
    if (!t) return
    const time = Number(t.time ?? 0)
    const sunrise = Number(t.sunrise ?? 7)
    const sunset = Number(t.sunset ?? 20)
    const isDay = time >= sunrise && time < sunset
    const target = isDay ? sunset : sunrise
    let deltaHours = target - time
    if (deltaHours < 0) deltaHours += 24
    const dayLength = Number(t.dayLengthMinutes ?? 60)
    const minutesPerGameHour = dayLength / 24
    const out: GameTime = {
      dayLengthMinutes: dayLength,
      timeScale: Number(t.timeScale ?? 1),
      sunrise,
      sunset,
      time,
      isDay,
      minutesUntilChange: Math.round(deltaHours * minutesPerGameHour)
    }
    this.emit('time', out)
    return out
  }

  async pollTeam() {
    const res = await this.request({ getTeamInfo: {} })
    if (!res.teamInfo) return
    this.emit('team', this.mapTeam(res.teamInfo))
  }

  private mapTeam(teamInfo: any): TeamState {
    const leaderSteamId = String(teamInfo.leaderSteamId ?? '')
    return {
      leaderSteamId,
      members: (teamInfo.members ?? []).map((m: any) => {
        const steamId = String(m.steamId ?? '')
        return {
          steamId,
          name: m.name ?? 'Unknown',
          x: Number(m.x ?? 0),
          y: Number(m.y ?? 0),
          isOnline: !!m.isOnline,
          isAlive: !!m.isAlive,
          spawnTime: Number(m.spawnTime ?? 0),
          deathTime: Number(m.deathTime ?? 0),
          isLeader: steamId === leaderSteamId,
          afkSeconds: 0,
          isAfk: false
        }
      })
    }
  }

  async fetchMap(): Promise<MapMeta | undefined> {
    const res = await this.request({ getMap: {} }, 40_000)
    const m = res.map
    if (!m) return
    const monuments: Monument[] = (m.monuments ?? []).map((mo: any) => ({
      token: mo.token,
      name: monumentName(mo.token),
      x: Number(mo.x ?? 0),
      y: Number(mo.y ?? 0)
    }))
    const meta: MapMeta = {
      width: Number(m.width ?? 0),
      height: Number(m.height ?? 0),
      oceanMargin: Number(m.oceanMargin ?? 0),
      monuments,
      imageDataUrl: m.jpgImage ? `data:image/jpeg;base64,${m.jpgImage}` : '',
      mapSize: 0
    }
    this.emit('map', meta)
    return meta
  }

  async pollMarkers() {
    const res = await this.request({ getMapMarkers: {} })
    const markers: MapMarker[] = (res.mapMarkers?.markers ?? []).map(
      (mk: any): MapMarker => ({
        id: Number(mk.id ?? 0),
        type: (mk.type ?? 'Unknown') as MapMarker['type'],
        x: Number(mk.x ?? 0),
        y: Number(mk.y ?? 0),
        steamId: mk.steamId ? String(mk.steamId) : undefined,
        name: mk.name,
        rotation: Number(mk.rotation ?? 0),
        radius: Number(mk.radius ?? 0),
        outOfStock: !!mk.outOfStock,
        sellOrders: (mk.sellOrders ?? []).map((o: any) => ({
          itemId: Number(o.itemId ?? 0),
          quantity: Number(o.quantity ?? 0),
          currencyId: Number(o.currencyId ?? 0),
          costPerItem: Number(o.costPerItem ?? 0),
          amountInStock: Number(o.amountInStock ?? 0),
          itemIsBlueprint: !!o.itemIsBlueprint,
          currencyIsBlueprint: !!o.currencyIsBlueprint,
          itemCondition: o.itemCondition,
          itemConditionMax: o.itemConditionMax
        }))
      })
    )
    this.emit('markers', markers)
  }

  /* -------------------------------------------------------------- */
  /* Entities                                                        */
  /* -------------------------------------------------------------- */

  async getEntityInfo(entityId: string) {
    const res = await this.request({
      entityId: Number(entityId),
      getEntityInfo: {}
    })
    return res.entityInfo
  }

  async setEntityValue(entityId: string, value: boolean) {
    return this.request({
      entityId: Number(entityId),
      setEntityValue: { value }
    })
  }

  async sendTeamMessage(message: string) {
    return this.request({ sendTeamMessage: { message } })
  }

  async promoteToLeader(steamId: string) {
    return this.request({ promoteToLeader: { steamId } })
  }

  async getTeamChat(): Promise<TeamChatMessage[]> {
    const res = await this.request({ getTeamChat: {} })
    return (res.teamChat?.messages ?? []).map((m: any) => ({
      steamId: String(m.steamId ?? ''),
      name: m.name ?? '',
      message: m.message ?? '',
      color: m.color ?? '#ffffff',
      time: Number(m.time ?? 0) * 1000
    }))
  }

  /* -------------------------------------------------------------- */
  /* Broadcasts                                                      */
  /* -------------------------------------------------------------- */

  private onBroadcast(raw: any) {
    const message = this.plain(raw)
    const b = message?.broadcast
    if (!b) return

    if (b.teamChanged?.teamInfo) {
      this.emit('team', this.mapTeam(b.teamChanged.teamInfo))
    }

    if (b.teamMessage?.message) {
      const m = b.teamMessage.message
      this.emit('chat', {
        steamId: String(m.steamId ?? ''),
        name: m.name ?? '',
        message: m.message ?? '',
        color: m.color ?? '#ffffff',
        time: Number(m.time ?? 0) * 1000
      } as TeamChatMessage)
    }

    if (b.entityChanged) {
      this.emit('entity', {
        entityId: String(b.entityChanged.entityId),
        payload: b.entityChanged.payload
      })
    }
  }
}

function noop() {
  /* polling errors are surfaced via the status event */
}
