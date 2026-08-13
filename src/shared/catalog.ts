import type {
  AlertRule,
  AlertRules,
  EventCategory,
  EventKind
} from './types'
import itemNames from './items.json'

/* ------------------------------------------------------------------ */
/* Items                                                               */
/* ------------------------------------------------------------------ */

const ITEMS = itemNames as Record<string, string>

export function itemName(id: number | string): string {
  return ITEMS[String(id)] ?? `Item #${id}`
}

/* ------------------------------------------------------------------ */
/* Monuments                                                           */
/* ------------------------------------------------------------------ */

/** Monument token -> display name. Tokens come from AppMap.monuments. */
export const MONUMENTS: Record<string, string> = {
  AbandonedMilitaryBase: 'Abandoned Military Base',
  airfield_display_name: 'Airfield',
  arctic_base_a: 'Arctic Research Base',
  bandit_camp: 'Bandit Camp',
  cave: 'Cave',
  compound: 'Outpost',
  dome_monument_name: 'Dome',
  excavator: 'Giant Excavator Pit',
  ferryterminal: 'Ferry Terminal',
  fishing_village_display_name: 'Fishing Village',
  gas_station: 'Oxum’s Gas Station',
  harbor_2_display_name: 'Harbor',
  harbor_display_name: 'Harbor',
  junkyard_display_name: 'Junkyard',
  large_fishing_village_display_name: 'Large Fishing Village',
  large_oil_rig: 'Large Oil Rig',
  launchsite: 'Launch Site',
  lighthouse_display_name: 'Lighthouse',
  military_tunnels_display_name: 'Military Tunnel',
  mining_outpost_display_name: 'Mining Outpost',
  mining_quarry_hqm_display_name: 'HQM Quarry',
  mining_quarry_stone_display_name: 'Stone Quarry',
  mining_quarry_sulfur_display_name: 'Sulfur Quarry',
  missile_silo_monument: 'Missile Silo',
  oil_rig_small: 'Oil Rig',
  power_plant_display_name: 'Power Plant',
  radtown_display_name: 'Radtown',
  radtown_small_3: 'Sewer Branch',
  satellite_dish_display_name: 'Satellite Dish',
  sewer_display_name: 'Sewer Branch',
  stables_a: 'Ranch',
  stables_b: 'Large Barn',
  supermarket: 'Abandoned Supermarket',
  swamp_c: 'Abandoned Cabins',
  train_tunnel_display_name: 'Train Tunnel',
  train_tunnel_link_display_name: 'Train Tunnel Link',
  train_yard_display_name: 'Train Yard',
  underwater_lab: 'Underwater Lab',
  water_treatment_plant_display_name: 'Water Treatment Plant',
  nuclear_missile_silo: 'Missile Silo'
}

export function monumentName(token: string): string {
  return MONUMENTS[token] ?? token.replace(/_display_name$/, '').replace(/_/g, ' ')
}

export const LARGE_OIL_RIG_TOKEN = 'large_oil_rig'
export const SMALL_OIL_RIG_TOKEN = 'oil_rig_small'

/* ------------------------------------------------------------------ */
/* Event catalog                                                       */
/* ------------------------------------------------------------------ */

export interface EventDef {
  kind: EventKind
  category: EventCategory
  label: string
  description: string
  icon: string
  color: string
  /** default alert rule for this event */
  def: AlertRule
}

const on = (over: Partial<AlertRule> = {}): AlertRule => ({
  enabled: true,
  desktop: true,
  inApp: true,
  sound: true,
  teamChat: false,
  mapPing: true,
  ...over
})

const quiet = (over: Partial<AlertRule> = {}): AlertRule => ({
  enabled: true,
  desktop: false,
  inApp: true,
  sound: false,
  teamChat: false,
  mapPing: false,
  ...over
})

const off = (over: Partial<AlertRule> = {}): AlertRule => ({
  enabled: false,
  desktop: false,
  inApp: false,
  sound: false,
  teamChat: false,
  mapPing: false,
  ...over
})

export const CATEGORIES: {
  id: EventCategory
  label: string
  description: string
  icon: string
}[] = [
  {
    id: 'map',
    label: 'Map events',
    description: 'Cargo Ship, Patrol Helicopter, Chinook, Bradley and locked crates',
    icon: 'cargo'
  },
  {
    id: 'oilrig',
    label: 'Oil Rigs',
    description: 'Heavy scientists called and crate respawns on both rigs',
    icon: 'oilrig'
  },
  {
    id: 'team',
    label: 'Team',
    description: 'Deaths, logins, leadership and team chat',
    icon: 'team'
  },
  {
    id: 'devices',
    label: 'Smart devices',
    description: 'Smart Alarms, Smart Switches and Storage Monitors',
    icon: 'alarm'
  },
  {
    id: 'shops',
    label: 'Vending machines',
    description: 'New shops and restocked listings across the map',
    icon: 'shop'
  },
  {
    id: 'server',
    label: 'Server',
    description: 'Connection state and map wipes',
    icon: 'server'
  }
]

export const EVENTS: EventDef[] = [
  /* ---- map -------------------------------------------------------- */
  {
    kind: 'cargo.spawn',
    category: 'map',
    label: 'Cargo Ship spawned',
    description: 'A Cargo Ship entered the map.',
    icon: 'cargo',
    color: '#4f9bd9',
    def: on()
  },
  {
    kind: 'cargo.egress',
    category: 'map',
    label: 'Cargo Ship entering egress',
    description: 'The Cargo Ship is about to start leaving the map.',
    icon: 'cargo',
    color: '#4f9bd9',
    def: on()
  },
  {
    kind: 'cargo.despawn',
    category: 'map',
    label: 'Cargo Ship left',
    description: 'The Cargo Ship despawned.',
    icon: 'cargo',
    color: '#4f9bd9',
    def: quiet()
  },
  {
    kind: 'heli.spawn',
    category: 'map',
    label: 'Patrol Helicopter spawned',
    description: 'A Patrol Helicopter entered the map.',
    icon: 'heli',
    color: '#e2574c',
    def: on()
  },
  {
    kind: 'heli.leave',
    category: 'map',
    label: 'Patrol Helicopter left',
    description: 'The Patrol Helicopter left the map without being destroyed.',
    icon: 'heli',
    color: '#e2574c',
    def: quiet()
  },
  {
    kind: 'heli.downed',
    category: 'map',
    label: 'Patrol Helicopter taken down',
    description: 'The Patrol Helicopter was destroyed — loot is on the ground.',
    icon: 'heli',
    color: '#e2574c',
    def: on()
  },
  {
    kind: 'ch47.spawn',
    category: 'map',
    label: 'Chinook 47 spawned',
    description: 'A CH47 entered the map to drop a locked crate.',
    icon: 'ch47',
    color: '#8f7fdd',
    def: on()
  },
  {
    kind: 'ch47.despawn',
    category: 'map',
    label: 'Chinook 47 left',
    description: 'The CH47 left the map.',
    icon: 'ch47',
    color: '#8f7fdd',
    def: quiet()
  },
  {
    kind: 'crate.spawn',
    category: 'map',
    label: 'Locked Crate dropped',
    description: 'A locked crate landed somewhere on the map.',
    icon: 'crate',
    color: '#d9a441',
    def: on()
  },
  {
    kind: 'crate.despawn',
    category: 'map',
    label: 'Locked Crate gone',
    description: 'A locked crate was looted or despawned.',
    icon: 'crate',
    color: '#d9a441',
    def: quiet()
  },
  {
    kind: 'explosion.bradley',
    category: 'map',
    label: 'Bradley APC destroyed',
    description: 'Bradley was destroyed at Launch Site.',
    icon: 'explosion',
    color: '#e2574c',
    def: on()
  },

  /* ---- oil rigs --------------------------------------------------- */
  {
    kind: 'oilrig.large.triggered',
    category: 'oilrig',
    label: 'Large Oil Rig triggered',
    description: 'Heavy scientists were called to Large Oil Rig.',
    icon: 'oilrig',
    color: '#f0803c',
    def: on()
  },
  {
    kind: 'oilrig.small.triggered',
    category: 'oilrig',
    label: 'Small Oil Rig triggered',
    description: 'Heavy scientists were called to Small Oil Rig.',
    icon: 'oilrig',
    color: '#f0803c',
    def: on()
  },
  {
    kind: 'oilrig.large.crate',
    category: 'oilrig',
    label: 'Large Oil Rig crate respawned',
    description: 'The locked crate is back on Large Oil Rig.',
    icon: 'crate',
    color: '#f0803c',
    def: on()
  },
  {
    kind: 'oilrig.small.crate',
    category: 'oilrig',
    label: 'Small Oil Rig crate respawned',
    description: 'The locked crate is back on Small Oil Rig.',
    icon: 'crate',
    color: '#f0803c',
    def: on()
  },

  /* ---- team ------------------------------------------------------- */
  {
    kind: 'team.death.self',
    category: 'team',
    label: 'You died',
    description: 'Your character died. Includes a death marker on the map.',
    icon: 'skull',
    color: '#cf3c3c',
    def: on()
  },
  {
    kind: 'team.death.mate',
    category: 'team',
    label: 'Teammate died',
    description: 'A teammate died. Includes a death marker at their last position.',
    icon: 'skull',
    color: '#cf3c3c',
    def: on()
  },
  {
    kind: 'player.death',
    category: 'team',
    label: 'Death push notification',
    description: 'Death notification pushed by Rust+ itself (includes the killer).',
    icon: 'skull',
    color: '#cf3c3c',
    def: on()
  },
  {
    kind: 'team.login',
    category: 'team',
    label: 'Teammate connected',
    description: 'A teammate came online.',
    icon: 'login',
    color: '#5cc98d',
    def: on({ desktop: false, sound: false })
  },
  {
    kind: 'team.logout',
    category: 'team',
    label: 'Teammate disconnected',
    description: 'A teammate went offline.',
    icon: 'logout',
    color: '#8a8f98',
    def: quiet()
  },
  {
    kind: 'team.joined',
    category: 'team',
    label: 'Player joined the team',
    description: 'Someone was added to your team.',
    icon: 'team',
    color: '#5cc98d',
    def: quiet()
  },
  {
    kind: 'team.left',
    category: 'team',
    label: 'Player left the team',
    description: 'Someone left or was kicked from your team.',
    icon: 'team',
    color: '#8a8f98',
    def: quiet()
  },
  {
    kind: 'team.leaderChanged',
    category: 'team',
    label: 'Team leader changed',
    description: 'Team leadership was transferred.',
    icon: 'crown',
    color: '#d9a441',
    def: quiet()
  },
  {
    kind: 'chat.message',
    category: 'team',
    label: 'Team chat message',
    description: 'A message was posted in in-game team chat.',
    icon: 'chat',
    color: '#4f9bd9',
    def: off({ enabled: true, inApp: true })
  },

  /* ---- devices ---------------------------------------------------- */
  {
    kind: 'alarm.triggered',
    category: 'devices',
    label: 'Smart Alarm triggered',
    description: 'A paired Smart Alarm went off.',
    icon: 'alarm',
    color: '#cf3c3c',
    def: on({ teamChat: false })
  },
  {
    kind: 'device.offline',
    category: 'devices',
    label: 'Device went offline',
    description: 'A paired smart device lost power or was destroyed.',
    icon: 'plug',
    color: '#e2574c',
    def: on({ sound: false })
  },
  {
    kind: 'device.online',
    category: 'devices',
    label: 'Device came online',
    description: 'A paired smart device is reachable again.',
    icon: 'plug',
    color: '#5cc98d',
    def: quiet()
  },
  {
    kind: 'storage.decaying',
    category: 'devices',
    label: 'Tool Cupboard running low',
    description: 'A monitored Tool Cupboard is about to start decaying.',
    icon: 'tc',
    color: '#f0803c',
    def: on()
  },

  /* ---- shops ------------------------------------------------------ */
  {
    kind: 'vending.new',
    category: 'shops',
    label: 'New vending machine',
    description: 'A new player vending machine appeared on the map.',
    icon: 'shop',
    color: '#5cc98d',
    def: quiet()
  },
  {
    kind: 'vending.restock',
    category: 'shops',
    label: 'Watched item in stock',
    description: 'An item on your watchlist is for sale in a vending machine.',
    icon: 'shop',
    color: '#5cc98d',
    def: on()
  },

  /* ---- server ----------------------------------------------------- */
  {
    kind: 'server.connected',
    category: 'server',
    label: 'Connected to server',
    description: 'The Rust+ connection was established.',
    icon: 'server',
    color: '#5cc98d',
    def: quiet()
  },
  {
    kind: 'server.disconnected',
    category: 'server',
    label: 'Lost connection',
    description: 'The Rust+ connection dropped.',
    icon: 'server',
    color: '#e2574c',
    def: on({ sound: false })
  },
  {
    kind: 'server.wipe',
    category: 'server',
    label: 'Map wiped',
    description: 'The server wiped — a new map is live.',
    icon: 'wipe',
    color: '#d9a441',
    def: on()
  }
]

export const EVENT_BY_KIND: Record<EventKind, EventDef> = EVENTS.reduce(
  (acc, e) => {
    acc[e.kind] = e
    return acc
  },
  {} as Record<EventKind, EventDef>
)

export function defaultAlertRules(): AlertRules {
  return EVENTS.reduce((acc, e) => {
    acc[e.kind] = { ...e.def }
    return acc
  }, {} as AlertRules)
}

/* ------------------------------------------------------------------ */
/* Grid helpers                                                        */
/* ------------------------------------------------------------------ */

/** Rust map grid cells are 146.28 world units wide. */
export const GRID_DIAMETER = 146.28

/**
 * Converts world coordinates to a Rust map grid reference (e.g. "K12").
 * Returns null when the position is outside the playable map (ocean).
 */
export function gridFromCoords(
  x: number,
  y: number,
  mapSize: number
): string | null {
  if (x < 0 || y < 0 || x > mapSize || y > mapSize) return null
  const cells = Math.floor(mapSize / GRID_DIAMETER)
  const col = Math.min(Math.floor(x / GRID_DIAMETER), cells)
  const row = Math.min(
    Math.floor((mapSize - y) / GRID_DIAMETER),
    cells
  )
  let label = ''
  let n = col
  do {
    label = String.fromCharCode(65 + (n % 26)) + label
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return `${label}${row}`
}
