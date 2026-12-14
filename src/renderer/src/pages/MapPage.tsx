import React, { useState } from 'react'
import { api, useApp } from '../state'
import { MapView, type MapHit } from '../components/MapView'
import { Icon } from '../components/Icon'
import { Toggle, Empty, timeAgo } from '../components/ui'
import { gridFromCoords } from '@shared/catalog'
import type { Settings } from '@shared/types'

const LAYERS: { key: keyof Settings; label: string }[] = [
  { key: 'mapShowTeam', label: 'Team members' },
  { key: 'mapShowDeaths', label: 'Death markers' },
  { key: 'mapShowMonuments', label: 'Monument names' },
  { key: 'mapShowGrid', label: 'Grid' }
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
          <h2>Recent deaths</h2>
        </div>
        <div className="scroll-y" style={{ flex: 1 }}>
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
