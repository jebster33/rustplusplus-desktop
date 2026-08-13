import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import type {
  ActiveTimer,
  DeathMarker,
  EventKind,
  GameEvent,
  MapMarker,
  MapMeta,
  ServerInfo,
  Settings,
  TeamMember,
  TeamState
} from '@shared/types'
import {
  EVENT_BY_KIND,
  LARGE_OIL_RIG_TOKEN,
  SMALL_OIL_RIG_TOKEN,
  gridFromCoords,
  itemName
} from '@shared/catalog'

interface TrackedMarker {
  marker: MapMarker
  firstSeen: number
  lastSeen: number
  /** monument token the marker sits on, if any */
  monumentToken?: string
  location: string
}

const NEAR_MONUMENT_RADIUS = 250
const HELI_DOWNED_RADIUS = 400
const HELI_DOWNED_WINDOW_MS = 45_000

/**
 * Derives in-game events by diffing successive map-marker and team snapshots.
 *
 * The Rust+ API has no event stream: the companion app polls `getMapMarkers`
 * and infers everything from what appears and disappears. This does the same,
 * with monument proximity used to attribute crates and Chinooks to Oil Rigs.
 */
export class EventEngine extends EventEmitter {
  private serverId: string
  private settings: Settings
  private mapMeta: MapMeta | null = null
  private info: ServerInfo | null = null
  private selfSteamId: string | null = null

  private tracked = new Map<number, TrackedMarker>()
  private primed = false

  private prevTeam: TeamState | null = null
  private lastPositions = new Map<string, { x: number; y: number; at: number }>()

  private cargoSpawnedAt = new Map<number, number>()
  private cargoEgressFired = new Set<number>()
  private crateSpawnedAt = new Map<number, number>()
  private recentExplosions: { x: number; y: number; at: number }[] = []
  private knownVendingItems = new Map<number, Set<number>>()

  private deaths: DeathMarker[] = []
  private wipeTime: number | null = null

  constructor(serverId: string, settings: Settings) {
    super()
    this.serverId = serverId
    this.settings = settings
  }

  updateSettings(settings: Settings) {
    this.settings = settings
  }

  setSelf(steamId: string | null) {
    this.selfSteamId = steamId
  }

  setMap(meta: MapMeta) {
    this.mapMeta = meta
  }

  setInfo(info: ServerInfo) {
    const prev = this.info
    this.info = info
    if (this.mapMeta) this.mapMeta.mapSize = info.mapSize
    if (
      prev &&
      this.wipeTime !== null &&
      info.wipeTime > 0 &&
      info.wipeTime !== this.wipeTime
    ) {
      this.push('server.wipe', {
        title: 'Map wiped',
        body: `${info.name} wiped — new seed ${info.seed}.`
      })
      this.reset()
    }
    this.wipeTime = info.wipeTime
  }

  /** Forget derived state — used on wipe and on server switch. */
  reset() {
    this.tracked.clear()
    this.primed = false
    this.cargoSpawnedAt.clear()
    this.cargoEgressFired.clear()
    this.crateSpawnedAt.clear()
    this.recentExplosions = []
    this.knownVendingItems.clear()
    this.deaths = []
    this.prevTeam = null
    this.lastPositions.clear()
  }

  get deathMarkers(): DeathMarker[] {
    const cutoff = Date.now() - this.settings.deathMarkerDurationMs
    this.deaths = this.deaths.filter((d) => d.time >= cutoff)
    return this.deaths
  }

  /* -------------------------------------------------------------- */
  /* Helpers                                                         */
  /* -------------------------------------------------------------- */

  private grid(x: number, y: number): string {
    const size = this.info?.mapSize ?? 0
    if (!size) return ''
    return gridFromCoords(x, y, size) ?? 'Ocean'
  }

  private nearestMonument(x: number, y: number) {
    if (!this.mapMeta) return null
    let best: { token: string; name: string; dist: number } | null = null
    for (const m of this.mapMeta.monuments) {
      const dist = Math.hypot(m.x - x, m.y - y)
      if (!best || dist < best.dist) {
        best = { token: m.token, name: m.name, dist }
      }
    }
    if (!best || best.dist > NEAR_MONUMENT_RADIUS) return null
    return best
  }

  /** Human-friendly location: monument name if close, otherwise a grid ref. */
  private describe(x: number, y: number) {
    const mon = this.nearestMonument(x, y)
    const grid = this.grid(x, y)
    if (mon) return { label: mon.name, token: mon.token, grid }
    return { label: grid || 'unknown', token: undefined, grid }
  }

  private push(
    kind: EventKind,
    opts: {
      title: string
      body: string
      x?: number
      y?: number
      location?: string
      meta?: Record<string, unknown>
    }
  ) {
    const def = EVENT_BY_KIND[kind]
    if (!def) return
    const event: GameEvent = {
      id: randomUUID(),
      kind,
      category: def.category,
      serverId: this.serverId,
      title: opts.title,
      body: opts.body,
      time: Date.now(),
      x: opts.x,
      y: opts.y,
      location: opts.location,
      icon: def.icon,
      color: def.color,
      read: false,
      meta: opts.meta
    }
    this.emit('event', event)
  }

  /* -------------------------------------------------------------- */
  /* Map markers                                                     */
  /* -------------------------------------------------------------- */

  ingestMarkers(markers: MapMarker[]) {
    const now = Date.now()
    const seen = new Set<number>()

    for (const marker of markers) {
      seen.add(marker.id)
      const existing = this.tracked.get(marker.id)
      const desc = this.describe(marker.x, marker.y)
      marker.location = desc.label

      if (existing) {
        existing.marker = marker
        existing.lastSeen = now
        existing.location = desc.label
        if (marker.type === 'VendingMachine') this.diffVending(marker)
        continue
      }

      const entry: TrackedMarker = {
        marker,
        firstSeen: now,
        lastSeen: now,
        monumentToken: desc.token,
        location: desc.label
      }
      this.tracked.set(marker.id, entry)

      // The first poll after connecting reflects existing world state, not
      // things that just happened — record it silently.
      if (!this.primed) {
        if (marker.type === 'CargoShip') this.cargoSpawnedAt.set(marker.id, now)
        if (marker.type === 'Crate') this.crateSpawnedAt.set(marker.id, now)
        if (marker.type === 'VendingMachine') this.diffVending(marker, true)
        continue
      }

      this.onMarkerAppeared(entry)
    }

    for (const [id, entry] of [...this.tracked.entries()]) {
      if (seen.has(id)) continue
      this.tracked.delete(id)
      if (this.primed) this.onMarkerVanished(entry)
    }

    this.primed = true
    this.tickTimers()
  }

  private onMarkerAppeared(entry: TrackedMarker) {
    const { marker } = entry
    const loc = entry.location
    const grid = this.grid(marker.x, marker.y)
    const at = grid && grid !== loc ? `${loc} (${grid})` : loc

    switch (marker.type) {
      case 'CargoShip': {
        this.cargoSpawnedAt.set(marker.id, Date.now())
        this.push('cargo.spawn', {
          title: 'Cargo Ship spawned',
          body: `Cargo Ship entered the map at ${grid}.`,
          x: marker.x,
          y: marker.y,
          location: grid
        })
        break
      }
      case 'PatrolHelicopter': {
        this.push('heli.spawn', {
          title: 'Patrol Helicopter spawned',
          body: `Patrol Helicopter entered the map at ${grid}.`,
          x: marker.x,
          y: marker.y,
          location: grid
        })
        break
      }
      case 'CH47': {
        const rig = this.oilRigKind(entry.monumentToken)
        if (rig) {
          this.push(
            rig === 'large'
              ? 'oilrig.large.triggered'
              : 'oilrig.small.triggered',
            {
              title: `${rig === 'large' ? 'Large' : 'Small'} Oil Rig triggered`,
              body: `Heavy Scientists have been called to ${loc}.`,
              x: marker.x,
              y: marker.y,
              location: loc
            }
          )
        } else {
          this.push('ch47.spawn', {
            title: 'Chinook 47 spawned',
            body: `CH47 entered the map at ${grid}.`,
            x: marker.x,
            y: marker.y,
            location: grid
          })
        }
        break
      }
      case 'Crate': {
        this.crateSpawnedAt.set(marker.id, Date.now())
        const rig = this.oilRigKind(entry.monumentToken)
        if (rig) {
          this.push(
            rig === 'large' ? 'oilrig.large.crate' : 'oilrig.small.crate',
            {
              title: `Locked Crate — ${loc}`,
              body: `The locked crate has respawned on ${loc}.`,
              x: marker.x,
              y: marker.y,
              location: loc
            }
          )
        } else {
          this.push('crate.spawn', {
            title: 'Locked Crate dropped',
            body: `A locked crate is available at ${at}.`,
            x: marker.x,
            y: marker.y,
            location: loc
          })
        }
        break
      }
      case 'Explosion': {
        this.recentExplosions.push({
          x: marker.x,
          y: marker.y,
          at: Date.now()
        })
        const mon = this.nearestMonument(marker.x, marker.y)
        if (mon?.token === 'launchsite') {
          this.push('explosion.bradley', {
            title: 'Bradley APC destroyed',
            body: `Bradley went down at ${mon.name}.`,
            x: marker.x,
            y: marker.y,
            location: mon.name
          })
        }
        break
      }
      case 'VendingMachine': {
        this.diffVending(marker, true)
        this.push('vending.new', {
          title: 'New vending machine',
          body: `${marker.name || 'A shop'} appeared at ${grid}.`,
          x: marker.x,
          y: marker.y,
          location: grid
        })
        break
      }
      default:
        break
    }
  }

  private onMarkerVanished(entry: TrackedMarker) {
    const { marker } = entry
    const grid = this.grid(marker.x, marker.y)

    switch (marker.type) {
      case 'CargoShip': {
        this.cargoSpawnedAt.delete(marker.id)
        this.cargoEgressFired.delete(marker.id)
        this.push('cargo.despawn', {
          title: 'Cargo Ship left',
          body: 'The Cargo Ship has left the map.'
        })
        break
      }
      case 'PatrolHelicopter': {
        const downed = this.wasDowned(marker)
        if (downed) {
          this.push('heli.downed', {
            title: 'Patrol Helicopter taken down',
            body: `The Patrol Helicopter was destroyed at ${grid}. Loot is burning.`,
            x: marker.x,
            y: marker.y,
            location: grid
          })
        } else {
          this.push('heli.leave', {
            title: 'Patrol Helicopter left',
            body: 'The Patrol Helicopter left the map without being destroyed.'
          })
        }
        break
      }
      case 'CH47': {
        if (!this.oilRigKind(entry.monumentToken)) {
          this.push('ch47.despawn', {
            title: 'Chinook 47 left',
            body: 'The CH47 has left the map.'
          })
        }
        break
      }
      case 'Crate': {
        this.crateSpawnedAt.delete(marker.id)
        this.push('crate.despawn', {
          title: 'Locked Crate gone',
          body: `The locked crate at ${entry.location} was looted or despawned.`,
          x: marker.x,
          y: marker.y,
          location: entry.location
        })
        break
      }
      default:
        break
    }
  }

  private wasDowned(marker: MapMarker) {
    const now = Date.now()
    this.recentExplosions = this.recentExplosions.filter(
      (e) => now - e.at < HELI_DOWNED_WINDOW_MS
    )
    return this.recentExplosions.some(
      (e) => Math.hypot(e.x - marker.x, e.y - marker.y) < HELI_DOWNED_RADIUS
    )
  }

  private oilRigKind(token?: string): 'large' | 'small' | null {
    if (token === LARGE_OIL_RIG_TOKEN) return 'large'
    if (token === SMALL_OIL_RIG_TOKEN) return 'small'
    return null
  }

  private diffVending(marker: MapMarker, silent = false) {
    const watch = this.settings.shopWatchlist
    const previous = this.knownVendingItems.get(marker.id) ?? new Set<number>()
    const current = new Set<number>()

    for (const order of marker.sellOrders ?? []) {
      if (order.amountInStock <= 0) continue
      current.add(order.itemId)
      if (silent || previous.has(order.itemId)) continue
      if (!watch.includes(order.itemId)) continue
      this.push('vending.restock', {
        title: `${itemName(order.itemId)} in stock`,
        body: `${order.quantity}x ${itemName(order.itemId)} for ${
          order.costPerItem
        }x ${itemName(order.currencyId)} at ${
          marker.name || 'a shop'
        } (${this.grid(marker.x, marker.y)}) — ${order.amountInStock} left.`,
        x: marker.x,
        y: marker.y,
        location: this.grid(marker.x, marker.y),
        meta: { itemId: order.itemId, markerId: marker.id }
      })
    }
    this.knownVendingItems.set(marker.id, current)
  }

  /* -------------------------------------------------------------- */
  /* Derived timers                                                  */
  /* -------------------------------------------------------------- */

  private tickTimers() {
    const now = Date.now()
    const egressMs = this.settings.cargoEgressMinutes * 60_000
    for (const [id, spawnedAt] of this.cargoSpawnedAt) {
      if (this.cargoEgressFired.has(id)) continue
      if (now - spawnedAt < egressMs) continue
      this.cargoEgressFired.add(id)
      const entry = this.tracked.get(id)
      this.push('cargo.egress', {
        title: 'Cargo Ship entering egress',
        body: 'The Cargo Ship is starting to leave the map.',
        x: entry?.marker.x,
        y: entry?.marker.y,
        location: entry ? this.grid(entry.marker.x, entry.marker.y) : undefined
      })
    }
  }

  get timers(): ActiveTimer[] {
    const out: ActiveTimer[] = []
    const egressMs = this.settings.cargoEgressMinutes * 60_000
    for (const [id, spawnedAt] of this.cargoSpawnedAt) {
      if (this.cargoEgressFired.has(id)) continue
      out.push({
        id: `cargo-${id}`,
        label: 'Cargo Ship egress',
        endsAt: spawnedAt + egressMs,
        color: '#4f9bd9',
        icon: 'cargo'
      })
    }
    const unlockMs = this.settings.crateUnlockMinutes * 60_000
    for (const [id, spawnedAt] of this.crateSpawnedAt) {
      const entry = this.tracked.get(id)
      if (!entry) continue
      if (this.oilRigKind(entry.monumentToken)) continue
      out.push({
        id: `crate-${id}`,
        label: `Crate unlocks — ${entry.location}`,
        endsAt: spawnedAt + unlockMs,
        color: '#d9a441',
        icon: 'crate'
      })
    }
    return out.sort((a, b) => a.endsAt - b.endsAt)
  }

  /* -------------------------------------------------------------- */
  /* Team                                                            */
  /* -------------------------------------------------------------- */

  ingestTeam(team: TeamState): TeamState {
    const now = Date.now()
    const prev = this.prevTeam
    const enriched: TeamState = {
      leaderSteamId: team.leaderSteamId,
      members: team.members.map((m) => this.enrich(m, now))
    }

    if (prev) {
      const prevById = new Map(prev.members.map((m) => [m.steamId, m]))
      for (const member of enriched.members) {
        const before = prevById.get(member.steamId)
        if (!before) {
          this.push('team.joined', {
            title: 'Joined the team',
            body: `${member.name} joined your team.`,
            meta: { steamId: member.steamId }
          })
          continue
        }

        if (before.isAlive && !member.isAlive) {
          const isSelf = member.steamId === this.selfSteamId
          const last =
            this.lastPositions.get(member.steamId) ??
            ({ x: member.x, y: member.y } as { x: number; y: number })
          const grid = this.grid(last.x, last.y)
          this.deaths.unshift({
            id: randomUUID(),
            steamId: member.steamId,
            name: member.name,
            x: last.x,
            y: last.y,
            time: now
          })
          this.deaths = this.deaths.slice(0, 50)
          this.push(isSelf ? 'team.death.self' : 'team.death.mate', {
            title: isSelf ? 'You died' : `${member.name} died`,
            body: isSelf
              ? `You died at ${grid}.`
              : `${member.name} died at ${grid}.`,
            x: last.x,
            y: last.y,
            location: grid,
            meta: { steamId: member.steamId }
          })
        }

        if (!before.isOnline && member.isOnline) {
          this.push('team.login', {
            title: `${member.name} connected`,
            body: `${member.name} is now online.`,
            meta: { steamId: member.steamId }
          })
        }
        if (before.isOnline && !member.isOnline) {
          this.push('team.logout', {
            title: `${member.name} disconnected`,
            body: `${member.name} went offline.`,
            meta: { steamId: member.steamId }
          })
        }
      }

      for (const before of prev.members) {
        if (!enriched.members.some((m) => m.steamId === before.steamId)) {
          this.push('team.left', {
            title: 'Left the team',
            body: `${before.name} is no longer in your team.`,
            meta: { steamId: before.steamId }
          })
        }
      }

      if (prev.leaderSteamId !== enriched.leaderSteamId) {
        const leader = enriched.members.find(
          (m) => m.steamId === enriched.leaderSteamId
        )
        this.push('team.leaderChanged', {
          title: 'Team leader changed',
          body: `${leader?.name ?? 'Someone'} is now the team leader.`,
          meta: { steamId: enriched.leaderSteamId }
        })
      }
    }

    this.prevTeam = enriched
    return enriched
  }

  /** Adds AFK tracking by watching how long a member has stood still. */
  private enrich(member: TeamMember, now: number): TeamMember {
    const last = this.lastPositions.get(member.steamId)
    const moved =
      !last || Math.hypot(last.x - member.x, last.y - member.y) > 1.5
    if (moved || !member.isOnline) {
      this.lastPositions.set(member.steamId, {
        x: member.x,
        y: member.y,
        at: now
      })
    }
    const stillSince = this.lastPositions.get(member.steamId)?.at ?? now
    const afkSeconds = member.isOnline
      ? Math.floor((now - stillSince) / 1000)
      : 0
    return {
      ...member,
      afkSeconds,
      isAfk: member.isOnline && afkSeconds >= this.settings.afkThresholdSeconds
    }
  }
}
