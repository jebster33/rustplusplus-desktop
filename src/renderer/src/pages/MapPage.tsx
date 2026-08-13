import React, { useState } from 'react'
import { api, useApp } from '../state'
import { MapView, type MapHit } from '../components/MapView'
import { Icon, eventIcon } from '../components/Icon'
import { Toggle, Empty, timeAgo, countdown } from '../components/ui'
import { gridFromCoords, itemName } from '@shared/catalog'
import type { Settings } from '@shared/types'

const LAYERS: { key: keyof Settings; label: string }[] = [
  { key: 'mapShowTeam', label: 'Team members' },
  { key: 'mapShowEvents', label: 'Map events' },
  { key: 'mapShowDeaths', label: 'Death markers' },
  { key: 'mapShowMonuments', label: 'Monument names' },
  { key: 'mapShowGrid', label: 'Grid' },
  { key: 'mapShowVending', label: 'Vending machines' },
  { key: 'mapShowRadius', label: 'Event radius' }
]

export function MapPage() {
  const { state, now } = useApp()
  const [selected, setSelected] = useState<MapHit | null>(null)
  const [focus, setFocus] = useState<{
    x: number
    y: number
    nonce: number
  } | null>(null)

  const server = state.servers.find((s) => s.id === state.activeServerId)
  const mapSize = state.info?.mapSize ?? 0

  if (!state.map?.imageDataUrl) {
    return (
      <div style={{ padding: 40 }}>
        <Empty icon="map" title="Map not loaded yet">
          {state.connection === 'connected'
            ? 'Downloading the map image from the server…'
            : 'Connect to a server to load its map.'}
        </Empty>
      </div>
    )
  }

  const goTo = (x: number, y: number) =>
    setFocus({ x, y, nonce: Date.now() })

  return (
    <div className="map-page">
      <MapView
        map={state.map}
        mapSize={mapSize}
        markers={state.markers}
        team={state.team?.members ?? []}
        deaths={state.deaths}
        settings={state.settings}
        selfSteamId={server?.playerId}
        focus={focus}
        onSelect={setSelected}
      />

      <aside className="map-side">
        <div className="layer-toggles">
          {LAYERS.map((l) => (
            <div className="layer-row" key={String(l.key)}>
              <span className="grow">{l.label}</span>
              <Toggle
                small
                checked={Boolean(state.settings[l.key])}
                onChange={(v) => api.updateSettings({ [l.key]: v } as any)}
              />
            </div>
          ))}
        </div>

        {selected && (
          <div
            style={{
              padding: '13px 14px',
              borderBottom: '1px solid var(--line-soft)'
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginBottom: 6
              }}
            >
              <strong style={{ fontSize: 13.5 }}>{selected.title}</strong>
              <button
                className="btn ghost sm icon"
                style={{ marginLeft: 'auto' }}
                onClick={() => setSelected(null)}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
              {selected.sub}
            </div>
            {selected.marker?.sellOrders?.length ? (
              <div style={{ marginTop: 10, display: 'grid', gap: 5 }}>
                {selected.marker.sellOrders.slice(0, 8).map((o, i) => (
                  <div className="item-chip" key={i}>
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {o.quantity}x {itemName(o.itemId)}
                    </span>
                    <span className="qty">
                      {o.costPerItem} {itemName(o.currencyId)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            <button
              className="btn sm"
              style={{ marginTop: 10 }}
              onClick={() => goTo(selected.x, selected.y)}
            >
              <Icon name="target" size={13} />
              Center on map
            </button>
          </div>
        )}

        <div
          className="card-head"
          style={{ borderTop: 0, background: 'transparent' }}
        >
          <h2>On the map</h2>
        </div>
        <div className="scroll-y" style={{ flex: 1 }}>
          {state.timers.map((t) => (
            <div className="row" key={t.id}>
              <Icon
                name={eventIcon(t.icon)}
                size={16}
                style={{ color: t.color }}
              />
              <div className="grow">
                <div className="title">{t.label}</div>
              </div>
              <span className="mono" style={{ color: t.color }}>
                {countdown(t.endsAt, now)}
              </span>
            </div>
          ))}

          {state.markers
            .filter((m) =>
              ['CargoShip', 'PatrolHelicopter', 'CH47', 'Crate'].includes(
                m.type
              )
            )
            .map((m) => (
              <button
                className="row"
                key={m.id}
                style={{
                  width: '100%',
                  background: 'transparent',
                  border: 0,
                  borderBottom: '1px solid var(--line-soft)',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
                onClick={() => goTo(m.x, m.y)}
              >
                <div className="grow">
                  <div className="title">{label(m.type)}</div>
                  <div className="sub">
                    {m.location || gridFromCoords(m.x, m.y, mapSize) || 'Ocean'}
                  </div>
                </div>
                <Icon name="target" size={14} style={{ opacity: 0.5 }} />
              </button>
            ))}

          {state.deaths.map((d) => (
            <button
              className="row"
              key={d.id}
              style={{
                width: '100%',
                background: 'transparent',
                border: 0,
                borderBottom: '1px solid var(--line-soft)',
                cursor: 'pointer',
                textAlign: 'left'
              }}
              onClick={() => goTo(d.x, d.y)}
            >
              <Icon name="skull" size={16} style={{ color: 'var(--red)' }} />
              <div className="grow">
                <div className="title">{d.name}</div>
                <div className="sub">
                  died {timeAgo(d.time, now)} ·{' '}
                  {gridFromCoords(d.x, d.y, mapSize)}
                </div>
              </div>
            </button>
          ))}
        </div>
      </aside>
    </div>
  )
}

function label(type: string) {
  return (
    {
      CargoShip: 'Cargo Ship',
      PatrolHelicopter: 'Patrol Helicopter',
      CH47: 'Chinook 47',
      Crate: 'Locked Crate'
    } as Record<string, string>
  )[type] ?? type
}
