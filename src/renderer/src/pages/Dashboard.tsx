import React from 'react'
import { api, useApp } from '../state'
import { Icon, eventIcon } from '../components/Icon'
import {
  Card,
  Empty,
  Stat,
  countdown,
  duration,
  gameClock,
  timeAgo
} from '../components/ui'
import type { Route } from '../App'
import { gridFromCoords } from '@shared/catalog'

export function Dashboard({
  onNavigate
}: {
  onNavigate: (r: Route) => void
}) {
  const { state, now } = useApp()
  const { time, team, markers, devices, events, timers } = state
  // fall back to the last known server info so the header isn't blank while
  // the socket is still coming up
  const info =
    state.info ??
    state.servers.find((s) => s.id === state.activeServerId)?.cache ??
    null

  if (!state.activeServerId) {
    return (
      <Empty
        icon="server"
        title="No server paired yet"
        action={
          <button className="btn primary" onClick={() => onNavigate('servers')}>
            <Icon name="plus" size={15} />
            Add a server
          </button>
        }
      >
        In Rust press <strong>Esc → Rust+ → Pair With Server</strong>. The
        server shows up here within a second — no copy-pasting tokens.
      </Empty>
    )
  }

  const online = team?.members.filter((m) => m.isOnline).length ?? 0
  const alive = team?.members.filter((m) => m.isAlive).length ?? 0
  const activeMap = markers.filter((m) =>
    ['CargoShip', 'PatrolHelicopter', 'CH47', 'Crate'].includes(m.type)
  )
  const alarms = devices.filter((d) => d.type === 'alarm')
  const switches = devices.filter((d) => d.type === 'switch')
  const wipeAge = info?.wipeTime
    ? Math.floor(Date.now() / 1000) - info.wipeTime
    : 0

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{info?.name ?? 'Dashboard'}</h1>
          <p>
            {info?.map ?? '—'} · {info?.mapSize ?? 0} ·{' '}
            {info?.seed ? `seed ${info.seed}` : 'seed —'}
            {wipeAge > 0 && ` · wiped ${duration(wipeAge)} ago`}
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => api.reconnect()}>
            <Icon name="refresh" size={15} />
            Reconnect
          </button>
          <button className="btn primary" onClick={() => onNavigate('map')}>
            <Icon name="map" size={15} />
            Open map
          </button>
        </div>
      </div>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <Stat
          label="Players"
          value={`${info?.players ?? 0}/${info?.maxPlayers ?? 0}`}
          sub={
            info?.queuedPlayers
              ? `${info.queuedPlayers} queued`
              : 'no queue'
          }
          icon="team"
          color="var(--blue)"
        />
        <Stat
          label={time?.isDay ? 'Daytime' : 'Nighttime'}
          value={time ? gameClock(time.time) : '—'}
          sub={
            time
              ? `${time.isDay ? 'Sunset' : 'Sunrise'} in ${
                  time.minutesUntilChange
                } min`
              : '—'
          }
          icon={time?.isDay ? 'sun' : 'moon'}
          color={time?.isDay ? 'var(--yellow)' : 'var(--blue)'}
        />
        <Stat
          label="Team"
          value={`${online}/${team?.members.length ?? 0}`}
          sub={`${alive} alive`}
          icon="team"
          color="var(--green)"
        />
        <Stat
          label="Map activity"
          value={activeMap.length}
          sub={
            activeMap.length
              ? activeMap
                  .map((m) => shortName(m.type))
                  .filter((v, i, a) => a.indexOf(v) === i)
                  .join(', ')
              : 'quiet'
          }
          icon="cargo"
          color="var(--orange)"
        />
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 14 }}>
          <Card
            title="Live map events"
            icon="cargo"
            right={
              <button
                className="btn ghost sm"
                onClick={() => onNavigate('map')}
              >
                View map
              </button>
            }
            bodyClass=""
          >
            {activeMap.length === 0 ? (
              <div style={{ padding: '26px 16px' }}>
                <Empty icon="cargo" title="Nothing happening right now">
                  Cargo, Patrol Heli, Chinooks and locked crates appear here the
                  moment they hit the map.
                </Empty>
              </div>
            ) : (
              activeMap.map((m) => (
                <div className="row" key={m.id}>
                  <div
                    className="icon-tile"
                    style={{
                      background: `${markerColor(m.type)}22`,
                      color: markerColor(m.type)
                    }}
                  >
                    <Icon name={markerIcon(m.type)} size={17} />
                  </div>
                  <div className="grow">
                    <div className="title">{shortName(m.type)}</div>
                    <div className="sub">
                      {m.location ||
                        gridFromCoords(m.x, m.y, info?.mapSize ?? 0) ||
                        'Ocean'}
                    </div>
                  </div>
                  <span className="pill">
                    {gridFromCoords(m.x, m.y, info?.mapSize ?? 0) ?? 'Ocean'}
                  </span>
                </div>
              ))
            )}
          </Card>

          <Card title="Timers" icon="clock" bodyClass="">
            {timers.length === 0 ? (
              <div style={{ padding: 16, color: 'var(--text-faint)', fontSize: 13 }}>
                No active countdowns. Cargo egress and crate unlock timers land
                here automatically.
              </div>
            ) : (
              timers.map((t) => {
                const total = 60 * 60 * 1000
                const left = Math.max(0, t.endsAt - now)
                const pct = Math.max(0, Math.min(100, (left / total) * 100))
                return (
                  <div className="row" key={t.id} style={{ display: 'block' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        marginBottom: 7
                      }}
                    >
                      <Icon
                        name={eventIcon(t.icon)}
                        size={15}
                        style={{ color: t.color }}
                      />
                      <span className="title" style={{ flex: 1 }}>
                        {t.label}
                      </span>
                      <span className="mono" style={{ color: t.color }}>
                        {countdown(t.endsAt, now)}
                      </span>
                    </div>
                    <div className="timer-bar">
                      <div
                        style={{ width: `${pct}%`, background: t.color }}
                      />
                    </div>
                  </div>
                )
              })
            )}
          </Card>
        </div>

        <div style={{ display: 'grid', gap: 14 }}>
          <Card
            title="Recent events"
            icon="feed"
            right={
              <button
                className="btn ghost sm"
                onClick={() => onNavigate('events')}
              >
                All events
              </button>
            }
            bodyClass=""
          >
            {events.length === 0 ? (
              <div style={{ padding: 16, color: 'var(--text-faint)', fontSize: 13 }}>
                Nothing logged yet.
              </div>
            ) : (
              events.slice(0, 7).map((e) => (
                <div className="row" key={e.id}>
                  <div
                    className="icon-tile"
                    style={{ background: `${e.color}22`, color: e.color }}
                  >
                    <Icon name={eventIcon(e.icon)} size={16} />
                  </div>
                  <div className="grow">
                    <div className="title">{e.title}</div>
                    <div className="sub">{e.body}</div>
                  </div>
                  <span
                    style={{ fontSize: 11.5, color: 'var(--text-faint)' }}
                  >
                    {timeAgo(e.time, now)}
                  </span>
                </div>
              ))
            )}
          </Card>

          <Card
            title="Smart devices"
            icon="switch"
            right={
              <button
                className="btn ghost sm"
                onClick={() => onNavigate('devices')}
              >
                Manage
              </button>
            }
            bodyClass=""
          >
            {devices.length === 0 ? (
              <div style={{ padding: 16, color: 'var(--text-faint)', fontSize: 13 }}>
                Pair a Smart Switch, Smart Alarm or Storage Monitor in game to
                control it from here.
              </div>
            ) : (
              <>
                <div className="row">
                  <div className="icon-tile">
                    <Icon name="switch" size={17} />
                  </div>
                  <div className="grow">
                    <div className="title">
                      {switches.filter((s) => s.value).length}/{switches.length}{' '}
                      switches on
                    </div>
                    <div className="sub">
                      {switches.filter((s) => !s.online).length} offline
                    </div>
                  </div>
                </div>
                <div className="row">
                  <div className="icon-tile">
                    <Icon name="alarm" size={17} />
                  </div>
                  <div className="grow">
                    <div className="title">{alarms.length} smart alarms</div>
                    <div className="sub">
                      {alarms.filter((a) => a.notifyOnTrigger !== false).length}{' '}
                      notifying
                    </div>
                  </div>
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
    </>
  )
}

function shortName(type: string) {
  return (
    {
      CargoShip: 'Cargo Ship',
      PatrolHelicopter: 'Patrol Helicopter',
      CH47: 'Chinook 47',
      Crate: 'Locked Crate'
    } as Record<string, string>
  )[type] ?? type
}

function markerIcon(type: string) {
  return (
    {
      CargoShip: 'cargo',
      PatrolHelicopter: 'heli',
      CH47: 'ch47',
      Crate: 'crate'
    } as Record<string, any>
  )[type] ?? 'target'
}

function markerColor(type: string) {
  return (
    {
      CargoShip: '#4f9bd9',
      PatrolHelicopter: '#e2574c',
      CH47: '#9b83e0',
      Crate: '#d9a441'
    } as Record<string, string>
  )[type] ?? '#c9c2ba'
}
