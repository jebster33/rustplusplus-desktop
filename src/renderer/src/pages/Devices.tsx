import React, { useMemo, useState } from 'react'
import { api, useApp } from '../state'
import { Icon } from '../components/Icon'
import { Card, Empty, Toggle, Modal, Field, duration } from '../components/ui'
import type { DeviceType, SmartDevice } from '@shared/types'

const TABS: { id: DeviceType | 'all'; label: string; icon: any }[] = [
  { id: 'all', label: 'All', icon: 'dashboard' },
  { id: 'switch', label: 'Switches', icon: 'switch' },
  { id: 'alarm', label: 'Alarms', icon: 'alarm' },
  { id: 'storage', label: 'Storage', icon: 'box' }
]

export function Devices() {
  const { state } = useApp()
  const [tab, setTab] = useState<DeviceType | 'all'>('all')
  const [editing, setEditing] = useState<SmartDevice | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const devices = useMemo(
    () =>
      state.devices.filter((d) => (tab === 'all' ? true : d.type === tab)),
    [state.devices, tab]
  )

  const groups = useMemo(() => {
    const map = new Map<string, SmartDevice[]>()
    for (const d of devices) {
      const key = d.group || 'Ungrouped'
      map.set(key, [...(map.get(key) ?? []), d])
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [devices])

  const toggle = async (device: SmartDevice, value: boolean) => {
    setBusy(device.entityId)
    setError(null)
    try {
      const res: any = await api.setSwitch(device.entityId, value)
      if (res && res.ok === false) {
        setError(`${device.name}: ${res.error ?? 'could not be reached'}`)
      }
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Smart devices</h1>
          <p>
            Everything you paired in game — switches you can flip, alarms you
            can silence, and storage you can read.
          </p>
        </div>
        <div className="actions">
          <button
            className="btn"
            onClick={() =>
              state.devices.forEach((d) => api.refreshDevice(d.entityId))
            }
          >
            <Icon name="refresh" size={15} />
            Refresh all
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`chip${tab === t.id ? ' active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            <Icon name={t.icon} size={13} />
            {t.label}
            <span style={{ opacity: 0.6 }}>
              {t.id === 'all'
                ? state.devices.length
                : state.devices.filter((d) => d.type === t.id).length}
            </span>
          </button>
        ))}
      </div>

      {error && (
        <div
          style={{
            background: 'rgba(226,87,76,0.1)',
            border: '1px solid rgba(226,87,76,0.35)',
            color: 'var(--red)',
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 13,
            marginBottom: 14
          }}
        >
          {error}
        </div>
      )}

      {devices.length === 0 ? (
        <Card>
          <Empty icon="plug" title="No devices paired">
            In game, open a Smart Switch, Smart Alarm or Storage Monitor and
            press <strong>Pair</strong>. It shows up here instantly — Rust++ is
            listening for the same push Rust+ gets.
          </Empty>
        </Card>
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          {groups.map(([group, list]) => (
            <Card key={group} title={group} icon="box" bodyClass="">
              {list.map((d) => (
                <div className="row" key={d.entityId}>
                  <div
                    className="icon-tile"
                    style={{
                      color: d.online
                        ? d.type === 'alarm'
                          ? 'var(--red)'
                          : d.value
                            ? 'var(--green)'
                            : 'var(--text-dim)'
                        : 'var(--text-faint)'
                    }}
                  >
                    <Icon
                      name={
                        d.type === 'switch'
                          ? 'switch'
                          : d.type === 'alarm'
                            ? 'alarm'
                            : 'box'
                      }
                      size={18}
                    />
                  </div>

                  <div className="grow">
                    <div
                      className="title"
                      style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                    >
                      {d.name}
                      {!d.online && (
                        <span className="pill" style={{ color: 'var(--red)' }}>
                          offline
                        </span>
                      )}
                    </div>
                    <div className="sub">{describe(d)}</div>
                  </div>

                  {d.type === 'switch' && (
                    <Toggle
                      checked={d.value}
                      disabled={
                        !d.online ||
                        busy === d.entityId ||
                        state.connection !== 'connected'
                      }
                      onChange={(v) => toggle(d, v)}
                      title={d.value ? 'Turn off' : 'Turn on'}
                    />
                  )}

                  {d.type === 'alarm' && (
                    <Toggle
                      checked={d.notifyOnTrigger !== false}
                      onChange={(v) =>
                        api.updateDevice(d.entityId, { notifyOnTrigger: v })
                      }
                      title="Notify when triggered"
                    />
                  )}

                  <button
                    className="btn ghost sm icon"
                    title="Refresh"
                    onClick={() => api.refreshDevice(d.entityId)}
                  >
                    <Icon name="refresh" size={14} />
                  </button>
                  <button
                    className="btn ghost sm icon"
                    title="Device settings"
                    onClick={() => setEditing(d)}
                  >
                    <Icon name="settings" size={14} />
                  </button>
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}

      {editing && (
        <DeviceModal device={editing} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

function describe(d: SmartDevice) {
  if (d.type === 'switch') return d.value ? 'On' : 'Off'
  if (d.type === 'alarm')
    return d.notifyOnTrigger === false
      ? 'Notifications muted'
      : 'Notifies on trigger'
  const used = d.items?.reduce((n, i) => n + 1, 0) ?? 0
  const upkeep = d.protectionExpiry
    ? d.protectionExpiry - Math.floor(Date.now() / 1000)
    : 0
  const parts = [`${used}/${d.capacity ?? '?'} slots`]
  if (upkeep > 0) parts.push(`upkeep ${duration(upkeep)}`)
  else if (d.hasProtection === false) parts.push('no upkeep')
  return parts.join(' · ')
}

function DeviceModal({
  device,
  onClose
}: {
  device: SmartDevice
  onClose: () => void
}) {
  const { state } = useApp()
  const live =
    state.devices.find((d) => d.entityId === device.entityId) ?? device
  const [name, setName] = useState(live.name)
  const [group, setGroup] = useState(live.group)

  const save = () => {
    api.updateDevice(live.entityId, { name, group })
    onClose()
  }

  const upkeep = live.protectionExpiry
    ? live.protectionExpiry - Math.floor(Date.now() / 1000)
    : 0

  return (
    <Modal
      title={live.name}
      onClose={onClose}
      footer={
        <>
          <button
            className="btn danger"
            onClick={() => {
              api.removeDevice(live.entityId)
              onClose()
            }}
          >
            <Icon name="trash" size={14} />
            Unpair
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 14 }}>
        <Field label="Display name">
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Group" hint="Devices are grouped by this on the list.">
          <input
            className="input"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            placeholder="Main base"
          />
        </Field>

        {live.type === 'switch' && (
          <Field
            label="Automation"
            hint="Rust++ flips this switch when the in-game sun rises or sets."
          >
            <select
              className="input select"
              value={live.autoDayNight ?? 'off'}
              onChange={(e) =>
                api.updateDevice(live.entityId, {
                  autoDayNight: e.target.value as any
                })
              }
            >
              <option value="off">Manual only</option>
              <option value="onAtNight">Turn on at night, off at day</option>
              <option value="onAtDay">Turn on at day, off at night</option>
            </select>
          </Field>
        )}

        {live.type === 'storage' && (
          <>
            <div style={{ display: 'flex', gap: 10 }}>
              <span className="pill">
                {live.items?.length ?? 0}/{live.capacity ?? '?'} slots
              </span>
              {upkeep > 0 && (
                <span className="pill" style={{ color: 'var(--yellow)' }}>
                  upkeep {duration(upkeep)}
                </span>
              )}
            </div>
            <div className="item-grid">
              {(live.items ?? []).map((i, idx) => (
                <div className="item-chip" key={idx}>
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {i.name}
                  </span>
                  <span className="qty">{i.quantity}</span>
                </div>
              ))}
              {!live.items?.length && (
                <span style={{ color: 'var(--text-faint)', fontSize: 13 }}>
                  Empty, or not read yet.
                </span>
              )}
            </div>
          </>
        )}

        <div className="mono" style={{ color: 'var(--text-faint)' }}>
          entity {live.entityId}
        </div>
      </div>
    </Modal>
  )
}
