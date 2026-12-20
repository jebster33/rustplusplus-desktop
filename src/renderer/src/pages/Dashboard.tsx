import React from 'react'
import { api, useApp } from '../state'
import { Icon, eventIcon } from '../components/Icon'
import { Card, Empty, Stat, duration, gameClock, timeAgo } from '../components/ui'
import type { Route } from '../App'

export function Dashboard({
  onNavigate
}: {
  onNavigate: (r: Route) => void
}) {
  const { state, now } = useApp()
  const { time, team, devices, events, cameras } = state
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
  const serverCameras = cameras.filter((c) => c.serverId === state.activeServerId)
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
          label="Devices"
          value={devices.length}
          sub={`${devices.filter((d) => !d.online).length} offline`}
          icon="switch"
          color="var(--orange)"
        />
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 14 }}>
          <Card
            title="Cameras"
            icon="camera"
            right={
              <button
                className="btn ghost sm"
                onClick={() => onNavigate('cameras')}
              >
                Open viewer
              </button>
            }
            bodyClass=""
          >
            {serverCameras.length === 0 ? (
              <div style={{ padding: 16, color: 'var(--text-faint)', fontSize: 13 }}>
                Save a CCTV or turret camera ID to watch it from here.
              </div>
            ) : (
              serverCameras.slice(0, 6).map((c) => (
                <div className="row" key={c.cameraId}>
                  <div className="icon-tile">
                    <Icon name="camera" size={16} />
                  </div>
                  <div className="grow">
                    <div className="title">{c.name || c.cameraId}</div>
                    <div className="sub mono">{c.cameraId}</div>
                  </div>
                  {state.activeCamera?.cameraId === c.cameraId && (
                    <span className="pill">live</span>
                  )}
                </div>
              ))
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
