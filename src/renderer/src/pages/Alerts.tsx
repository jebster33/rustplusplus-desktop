import React, { useMemo, useState } from 'react'
import { api, useApp } from '../state'
import { Icon, eventIcon } from '../components/Icon'
import { Card, Check, Toggle, Slider, SettingRow } from '../components/ui'
import { CATEGORIES, EVENTS } from '@shared/catalog'
import type { AlertRule, EventKind } from '@shared/types'

const CHANNELS: {
  key: keyof AlertRule
  label: string
  title: string
}[] = [
  { key: 'desktop', label: 'Toast', title: 'Windows notification' },
  { key: 'inApp', label: 'In-app', title: 'Toast inside Rust++' },
  { key: 'sound', label: 'Sound', title: 'Play an alert tone' },
  { key: 'teamChat', label: 'Chat', title: 'Relay to in-game team chat' },
  { key: 'mapPing', label: 'Map', title: 'Highlight on the map' }
]

const PRESETS: {
  id: string
  label: string
  desc: string
  apply: (kind: EventKind) => Partial<AlertRule> | null
}[] = [
  {
    id: 'everything',
    label: 'Everything on',
    desc: 'Every event alerts you on desktop with sound.',
    apply: () => ({
      enabled: true,
      desktop: true,
      inApp: true,
      sound: true,
      mapPing: true
    })
  },
  {
    id: 'raid',
    label: 'Raid watch',
    desc: 'Alarms and deaths scream; map events stay quiet.',
    apply: (kind) => {
      const loud =
        kind === 'alarm.triggered' ||
        kind.startsWith('team.death') ||
        kind === 'player.death' ||
        kind === 'device.offline'
      return {
        enabled: true,
        desktop: loud,
        inApp: true,
        sound: loud,
        mapPing: true
      }
    }
  },
  {
    id: 'farm',
    label: 'Monument runs',
    desc: 'Cargo, heli, Chinook and oil rigs only.',
    apply: (kind) => {
      const wanted =
        kind.startsWith('cargo') ||
        kind.startsWith('heli') ||
        kind.startsWith('ch47') ||
        kind.startsWith('crate') ||
        kind.startsWith('oilrig') ||
        kind === 'explosion.bradley'
      return {
        enabled: true,
        desktop: wanted,
        inApp: true,
        sound: wanted,
        mapPing: true
      }
    }
  },
  {
    id: 'quiet',
    label: 'Silent',
    desc: 'Log everything, alert nothing.',
    apply: () => ({
      enabled: true,
      desktop: false,
      inApp: false,
      sound: false,
      teamChat: false
    })
  }
]

export function Alerts() {
  const { state } = useApp()
  const alerts = state.settings.alerts
  const [query, setQuery] = useState('')

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    return CATEGORIES.map((cat) => ({
      cat,
      events: EVENTS.filter(
        (e) =>
          e.category === cat.id &&
          (!q ||
            e.label.toLowerCase().includes(q) ||
            e.description.toLowerCase().includes(q))
      )
    })).filter((g) => g.events.length > 0)
  }, [query])

  const applyPreset = (preset: (typeof PRESETS)[number]) => {
    for (const e of EVENTS) {
      const patch = preset.apply(e.kind)
      if (patch) api.setAlertRule(e.kind, patch)
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <p>
            Every in-game event, and exactly how you want to hear about it.
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => api.resetAlerts()}>
            <Icon name="refresh" size={15} />
            Reset to defaults
          </button>
        </div>
      </div>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        {PRESETS.map((p) => (
          <button
            key={p.id}
            className="card"
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              padding: '14px 15px',
              background: 'var(--bg-1)'
            }}
            onClick={() => applyPreset(p)}
          >
            <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>
              {p.label}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-faint)', lineHeight: 1.45 }}>
              {p.desc}
            </div>
          </button>
        ))}
      </div>

      <Card title="Delivery" icon="volume">
        <SettingRow
          title="Mute all sounds"
          desc="Keeps toasts, silences every alert tone."
        >
          <Toggle
            checked={state.settings.masterMute}
            onChange={(v) => api.updateSettings({ masterMute: v })}
          />
        </SettingRow>
        <SettingRow title="Alert volume" desc="Applies to every sound.">
          <div style={{ width: 220 }}>
            <Slider
              min={0}
              max={1}
              step={0.05}
              value={state.settings.soundVolume}
              onChange={(v) => api.updateSettings({ soundVolume: v })}
              format={(v) => `${Math.round(v * 100)}%`}
            />
          </div>
        </SettingRow>
        <SettingRow
          title="In-app toast duration"
          desc="How long toasts stay on screen."
        >
          <div style={{ width: 220 }}>
            <Slider
              min={3000}
              max={30000}
              step={1000}
              value={state.settings.toastDurationMs}
              onChange={(v) => api.updateSettings({ toastDurationMs: v })}
              format={(v) => `${v / 1000}s`}
            />
          </div>
        </SettingRow>
      </Card>

      <div style={{ margin: '18px 0 12px', position: 'relative', maxWidth: 320 }}>
        <Icon
          name="search"
          size={14}
          style={{
            position: 'absolute',
            left: 10,
            top: 10,
            color: 'var(--text-faint)'
          }}
        />
        <input
          className="input"
          style={{ paddingLeft: 32 }}
          placeholder="Find an event…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {groups.map(({ cat, events }) => {
        const kinds = events.map((e) => e.kind)
        const allOn = kinds.every((k) => alerts[k]?.enabled)
        return (
          <div className="alert-group" key={cat.id}>
            <Card
              title={cat.label}
              icon={eventIcon(cat.icon)}
              bodyClass=""
              right={
                <>
                  <span
                    style={{ fontSize: 12, color: 'var(--text-faint)' }}
                  >
                    {cat.description}
                  </span>
                  <Toggle
                    small
                    checked={allOn}
                    title={allOn ? 'Disable category' : 'Enable category'}
                    onChange={(v) =>
                      api.bulkSetAlerts(kinds, { enabled: v })
                    }
                  />
                </>
              }
            >
              <div className="matrix-head">
                <span>Event</span>
                {CHANNELS.map((c) => (
                  <span key={c.key} title={c.title}>
                    {c.label}
                  </span>
                ))}
              </div>
              {events.map((e) => {
                const rule = alerts[e.kind]
                if (!rule) return null
                return (
                  <div
                    className={`matrix-row${rule.enabled ? '' : ' disabled'}`}
                    key={e.kind}
                  >
                    <div className="name">
                      <Toggle
                        small
                        checked={rule.enabled}
                        onChange={(v) =>
                          api.setAlertRule(e.kind, { enabled: v })
                        }
                      />
                      <div
                        className="icon-tile"
                        style={{
                          width: 28,
                          height: 28,
                          background: `${e.color}1f`,
                          color: e.color
                        }}
                      >
                        <Icon name={eventIcon(e.icon)} size={15} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="label">{e.label}</div>
                        <div className="desc">{e.description}</div>
                      </div>
                      <button
                        className="btn ghost sm"
                        title="Send a test notification"
                        style={{ marginLeft: 'auto', marginRight: 6 }}
                        onClick={() => api.testNotification(e.kind)}
                      >
                        Test
                      </button>
                    </div>
                    {CHANNELS.map((c) => (
                      <div className="cell" key={c.key}>
                        <Check
                          title={c.title}
                          disabled={!rule.enabled}
                          checked={Boolean(rule[c.key])}
                          onChange={(v) =>
                            api.setAlertRule(e.kind, { [c.key]: v })
                          }
                        />
                      </div>
                    ))}
                  </div>
                )
              })}
            </Card>
          </div>
        )
      })}
    </>
  )
}
