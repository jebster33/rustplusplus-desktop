import React, { useMemo, useState } from 'react'
import { api, useApp } from './state'
import { Icon, eventIcon, type IconName } from './components/Icon'
import { Setup } from './pages/Setup'
import { Dashboard } from './pages/Dashboard'
import { MapPage } from './pages/MapPage'
import { Devices } from './pages/Devices'
import { Team } from './pages/Team'
import { Events } from './pages/Events'
import { Alerts } from './pages/Alerts'
import { Cameras } from './pages/Cameras'
import { Servers } from './pages/Servers'
import { SettingsPage } from './pages/SettingsPage'
import { gameClock } from './components/ui'

export type Route =
  | 'dashboard'
  | 'map'
  | 'devices'
  | 'team'
  | 'events'
  | 'alerts'
  | 'cameras'
  | 'servers'
  | 'settings'

const NAV: { id: Route; label: string; icon: IconName; group: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', group: 'Server' },
  { id: 'map', label: 'Map', icon: 'map', group: 'Server' },
  { id: 'team', label: 'Team', icon: 'team', group: 'Server' },
  { id: 'devices', label: 'Smart devices', icon: 'switch', group: 'Server' },
  { id: 'cameras', label: 'Cameras', icon: 'camera', group: 'Server' },
  { id: 'events', label: 'Event feed', icon: 'feed', group: 'Alerts' },
  { id: 'alerts', label: 'Notifications', icon: 'bell', group: 'Alerts' },
  { id: 'servers', label: 'Servers', icon: 'server', group: 'App' },
  { id: 'settings', label: 'Settings', icon: 'settings', group: 'App' }
]

export default function App() {
  const { state, toasts, dismissToast } = useApp()
  const [route, setRoute] = useState<Route>('dashboard')

  const unread = useMemo(
    () => state.events.filter((e) => !e.read).length,
    [state.events]
  )

  if (!state.hasCredentials) {
    return (
      <div className="shell">
        <TitleBar />
        <Setup />
      </div>
    )
  }

  const grouped = NAV.reduce<Record<string, typeof NAV>>((acc, item) => {
    ;(acc[item.group] ??= []).push(item)
    return acc
  }, {})

  const flush = route === 'map' || route === 'team' || route === 'cameras'

  return (
    <div className="shell">
      <TitleBar />
      <div className="body">
        <aside className="sidebar">
          <ServerPicker onManage={() => setRoute('servers')} />
          <nav className="nav">
            {Object.entries(grouped).map(([group, items]) => (
              <React.Fragment key={group}>
                <div className="nav-label">{group}</div>
                {items.map((item) => (
                  <button
                    key={item.id}
                    className={`nav-item${route === item.id ? ' active' : ''}`}
                    onClick={() => {
                      setRoute(item.id)
                      if (item.id === 'events') api.markEventsRead()
                    }}
                  >
                    <Icon name={item.icon} size={17} />
                    {item.label}
                    {item.id === 'events' && unread > 0 && (
                      <span className="badge">{unread > 99 ? '99+' : unread}</span>
                    )}
                  </button>
                ))}
              </React.Fragment>
            ))}
          </nav>
          <div className="sidebar-foot">
            <span className={`dot ${state.fcmListening ? 'on' : 'off'}`} />
            {state.fcmListening ? 'Rust+ push connected' : 'Push offline'}
          </div>
        </aside>

        <main className={`content${flush ? ' flush' : ''}`}>
          {route === 'dashboard' && <Dashboard onNavigate={setRoute} />}
          {route === 'map' && <MapPage />}
          {route === 'devices' && <Devices />}
          {route === 'team' && <Team />}
          {route === 'events' && <Events />}
          {route === 'alerts' && <Alerts />}
          {route === 'cameras' && <Cameras />}
          {route === 'servers' && <Servers />}
          {route === 'settings' && <SettingsPage />}
        </main>
      </div>

      <div className="toasts">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="toast"
            style={{ borderLeftColor: t.event.color }}
          >
            <div
              className="icon-tile"
              style={{
                background: `${t.event.color}22`,
                color: t.event.color,
                width: 30,
                height: 30
              }}
            >
              <Icon name={eventIcon(t.event.icon)} size={16} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="t">{t.event.title}</div>
              <div className="b">{t.event.body}</div>
            </div>
            <button className="x" onClick={() => dismissToast(t.id)}>
              <Icon name="x" size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

function TitleBar() {
  const { state } = useApp()
  const conn = state.connection

  const label =
    conn === 'connected'
      ? state.info?.name ?? 'Connected'
      : conn === 'connecting'
        ? 'Connecting…'
        : conn === 'error'
          ? state.connectionError ?? 'Connection error'
          : 'Not connected'

  return (
    <header className="titlebar">
      <div className="brand">
        Rust<span className="plus">++</span>
      </div>
      {state.hasCredentials && (
        <div className="status-strip">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              className={`dot ${
                conn === 'connected'
                  ? 'on'
                  : conn === 'connecting'
                    ? 'warn pulse'
                    : conn === 'error'
                      ? 'err'
                      : 'off'
              }`}
            />
            {label}
          </span>
          {state.info && (
            <span>
              {state.info.players}/{state.info.maxPlayers}
              {state.info.queuedPlayers > 0 && ` (+${state.info.queuedPlayers})`}
            </span>
          )}
          {state.time && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Icon
                name={state.time.isDay ? 'sun' : 'moon'}
                size={13}
                style={{
                  color: state.time.isDay ? 'var(--yellow)' : 'var(--blue)'
                }}
              />
              {gameClock(state.time.time)}
            </span>
          )}
        </div>
      )}
      <div className="spacer" />
      <div className="win-buttons">
        <button onClick={() => api.windowMinimize()} title="Minimize">
          <Icon name="minimize" size={14} />
        </button>
        <button onClick={() => api.windowMaximize()} title="Maximize">
          <Icon name="maximize" size={13} />
        </button>
        <button
          className="close"
          onClick={() => api.windowClose()}
          title="Close to tray"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    </header>
  )
}

function ServerPicker({ onManage }: { onManage: () => void }) {
  const { state } = useApp()
  const server = state.servers.find((s) => s.id === state.activeServerId)

  return (
    <div className="server-picker">
      <button className="server-card" onClick={onManage}>
        {server?.img ? (
          <img className="thumb" src={server.img} alt="" />
        ) : (
          <div className="thumb" style={{ display: 'grid', placeItems: 'center' }}>
            <Icon name="server" size={16} style={{ opacity: 0.5 }} />
          </div>
        )}
        <div className="meta">
          <div className="name">{server?.name ?? 'No server selected'}</div>
          <div className="sub">
            {server ? (
              <>
                <span
                  className={`dot ${
                    state.connection === 'connected' ? 'on' : 'off'
                  }`}
                />
                {state.connection === 'connected'
                  ? `${state.info?.players ?? 0} online`
                  : state.connection}
              </>
            ) : (
              'Pair a server in game'
            )}
          </div>
        </div>
        <Icon name="settings" size={14} style={{ opacity: 0.45 }} />
      </button>
    </div>
  )
}
