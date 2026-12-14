import React from 'react'
import { api, useApp } from '../state'
import { Card, SettingRow, Slider, Toggle } from '../components/ui'
import type { ConnectionMode } from '@shared/types'

const ACCENTS = [
  '#cd412b',
  '#e0663a',
  '#d9a441',
  '#5f9e56',
  '#4f9bd9',
  '#9b83e0'
]

export function SettingsPage() {
  const { state } = useApp()
  const s = state.settings

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p>App behaviour, connection and appearance.</p>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 16, maxWidth: 880 }}>
        <Card title="General" icon="settings">
          <SettingRow
            title="Close to system tray"
            desc="Keeps notifications running when you close the window."
          >
            <Toggle
              checked={s.minimizeToTray}
              onChange={(v) => api.updateSettings({ minimizeToTray: v })}
            />
          </SettingRow>
          <SettingRow
            title="Launch on Windows startup"
            desc="Starts Rust++ in the tray when you sign in."
          >
            <Toggle
              checked={s.launchOnStartup}
              onChange={(v) => api.updateSettings({ launchOnStartup: v })}
            />
          </SettingRow>
          <SettingRow
            title="Start minimised"
            desc="Opens straight to the tray instead of the window."
          >
            <Toggle
              checked={s.startMinimized}
              onChange={(v) => api.updateSettings({ startMinimized: v })}
            />
          </SettingRow>
        </Card>

        <Card title="Appearance" icon="monitor">
          <SettingRow title="Accent colour" desc="Used across the whole UI.">
            <div style={{ display: 'flex', gap: 8 }}>
              {ACCENTS.map((c) => (
                <button
                  key={c}
                  onClick={() => api.updateSettings({ accent: c })}
                  title={c}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    background: c,
                    border:
                      s.accent === c
                        ? '2px solid var(--text)'
                        : '2px solid transparent',
                    cursor: 'pointer',
                    padding: 0
                  }}
                />
              ))}
            </div>
          </SettingRow>
          <SettingRow
            title="Death marker lifetime"
            desc="How long death crosses stay on the map."
          >
            <div style={{ width: 240 }}>
              <Slider
                min={30000}
                max={600000}
                step={30000}
                value={s.deathMarkerDurationMs}
                onChange={(v) =>
                  api.updateSettings({ deathMarkerDurationMs: v })
                }
                format={(v) => `${v / 60000} min`}
              />
            </div>
          </SettingRow>
        </Card>

        <Card title="Connection & polling" icon="clock">
          <p
            style={{
              margin: '0 0 6px',
              color: 'var(--text-faint)',
              fontSize: 12.5,
              lineHeight: 1.55
            }}
          >
            Facepunch rate-limits Rust+ per player (25 request tokens, refilling
            at 3/second). Rust++ queues requests so it stays under that limit.
            Changes apply straight away.
          </p>
          <SettingRow
            title="Connection"
            desc={
              state.viaProxy
                ? 'Currently going through Facepunch’s relay.'
                : 'How Rust++ reaches the game server.'
            }
          >
            <select
              className="input select"
              style={{ width: 240 }}
              value={s.connectionMode}
              onChange={(e) =>
                api.updateSettings({
                  connectionMode: e.target.value as ConnectionMode
                })
              }
            >
              <option value="auto">Automatic (direct, then relay)</option>
              <option value="direct">Direct to the server only</option>
              <option value="proxy">Facepunch relay only</option>
            </select>
          </SettingRow>
          <SettingRow
            title="Team polling"
            desc="Position, online and alive state of teammates."
          >
            <div style={{ width: 240 }}>
              <Slider
                min={3000}
                max={30000}
                step={1000}
                value={s.pollTeam}
                onChange={(v) => api.updateSettings({ pollTeam: v })}
                format={(v) => `${v / 1000}s`}
              />
            </div>
          </SettingRow>
          <SettingRow
            title="Server info polling"
            desc="Player count, queue and in-game time."
          >
            <div style={{ width: 240 }}>
              <Slider
                min={5000}
                max={120000}
                step={5000}
                value={s.pollInfo}
                onChange={(v) => api.updateSettings({ pollInfo: v })}
                format={(v) => `${v / 1000}s`}
              />
            </div>
          </SettingRow>
          <SettingRow
            title="AFK threshold"
            desc="How long a teammate must stand still to count as AFK."
          >
            <div style={{ width: 240 }}>
              <Slider
                min={60}
                max={1800}
                step={30}
                value={s.afkThresholdSeconds}
                onChange={(v) => api.updateSettings({ afkThresholdSeconds: v })}
                format={(v) => `${Math.round(v / 60)} min`}
              />
            </div>
          </SettingRow>
        </Card>

        <Card title="About" icon="link">
          <p
            style={{
              margin: 0,
              color: 'var(--text-dim)',
              fontSize: 13,
              lineHeight: 1.65
            }}
          >
            Rust++ is an unofficial desktop client for Facepunch's Rust+
            companion API, the same public API the official Rust+ mobile app
            uses. It reads server state and controls devices you have already
            paired. It never touches the game client or EAC.
          </p>
        </Card>
      </div>
    </>
  )
}
