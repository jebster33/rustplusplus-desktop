import React from 'react'
import { api, useApp } from '../state'
import { Card, SettingRow, Slider, Toggle } from '../components/ui'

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
          <p>App behaviour, polling and appearance.</p>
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

        <Card title="Polling & timers" icon="clock">
          <p
            style={{
              margin: '0 0 6px',
              color: 'var(--text-faint)',
              fontSize: 12.5,
              lineHeight: 1.55
            }}
          >
            Facepunch rate-limits Rust+ per player (25 request tokens, refilling
            at 3/second). Faster polling means quicker events but a higher
            chance of being throttled. Changes apply on the next reconnect.
          </p>
          <SettingRow
            title="Map event polling"
            desc="How often map markers are checked for cargo, heli, crates."
          >
            <div style={{ width: 240 }}>
              <Slider
                min={5000}
                max={60000}
                step={1000}
                value={s.pollMapMarkers}
                onChange={(v) => api.updateSettings({ pollMapMarkers: v })}
                format={(v) => `${v / 1000}s`}
              />
            </div>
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
          <SettingRow
            title="Cargo Ship egress timer"
            desc="Time from spawn until Cargo starts leaving. Server dependent."
          >
            <div style={{ width: 240 }}>
              <Slider
                min={20}
                max={90}
                step={1}
                value={s.cargoEgressMinutes}
                onChange={(v) => api.updateSettings({ cargoEgressMinutes: v })}
                format={(v) => `${v} min`}
              />
            </div>
          </SettingRow>
          <SettingRow
            title="Locked crate unlock timer"
            desc="Time from a crate landing until it unlocks."
          >
            <div style={{ width: 240 }}>
              <Slider
                min={30}
                max={240}
                step={5}
                value={s.crateUnlockMinutes}
                onChange={(v) => api.updateSettings({ crateUnlockMinutes: v })}
                format={(v) => `${v} min`}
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
            companion API — the same public API the official Rust+ mobile app
            uses. It reads server state and controls devices you have already
            paired; it never touches the game client or EAC.
          </p>
        </Card>
      </div>
    </>
  )
}
