import type {
  AlertRule,
  AlertRules,
  EventCategory,
  EventKind
} from './types'
import itemNames from './items.json'
import monumentTable from './monuments.json'
import eventCatalog from './events.json'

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

/**
 * Monument token -> display name. Tokens come from AppMap.monuments.
 * The table lives in monuments.json so the Rust backend reads the same data.
 */
export const MONUMENTS: Record<string, string> = monumentTable

export function monumentName(token: string): string {
  return MONUMENTS[token] ?? token.replace(/_display_name$/, '').replace(/_/g, ' ')
}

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

/**
 * The event catalog lives in events.json so the Rust backend and this UI share
 * one source of truth for kinds, categories, colours and default alert rules.
 */
interface CatalogFile {
  categories: { id: EventCategory; label: string; description: string; icon: string }[]
  events: (Omit<EventDef, 'def'> & { defaults: AlertRule })[]
}

const catalogFile = eventCatalog as unknown as CatalogFile

export const CATEGORIES: CatalogFile['categories'] = catalogFile.categories

export const EVENTS: EventDef[] = catalogFile.events.map((e) => ({
  kind: e.kind,
  category: e.category,
  label: e.label,
  description: e.description,
  icon: e.icon,
  color: e.color,
  def: e.defaults
}))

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
