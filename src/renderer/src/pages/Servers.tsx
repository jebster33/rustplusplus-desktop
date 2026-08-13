import React, { useState } from 'react'
import { api, useApp } from '../state'
import { Icon } from '../components/Icon'
import { Card, Empty, Modal, Field, duration } from '../components/ui'

export function Servers() {
  const { state } = useApp()
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({
    name: '',
    ip: '',
    port: '',
    playerId: '',
    playerToken: ''
  })
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const res = await api.addServerManually(form)
    if (res.ok) {
      setAdding(false)
      setForm({ name: '', ip: '', port: '', playerId: '', playerToken: '' })
    } else {
      setError(res.error ?? 'Could not add server')
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Servers</h1>
          <p>
            Paired servers arrive automatically over Rust+ push. You can also
            enter one by hand.
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => setAdding(true)}>
            <Icon name="plus" size={15} />
            Add manually
          </button>
        </div>
      </div>

      <Card bodyClass="" style={{ marginBottom: 16 }}>
        {state.servers.length === 0 ? (
          <Empty icon="server" title="No servers yet">
            In game press <strong>Esc → Rust+ → Pair With Server</strong>. Keep
            Rust++ running and it lands here on its own.
          </Empty>
        ) : (
          state.servers.map((s) => {
            const active = s.id === state.activeServerId
            const wipe = s.cache?.wipeTime
              ? Math.floor(Date.now() / 1000) - s.cache.wipeTime
              : 0
            return (
              <div className="row" key={s.id}>
                {s.img ? (
                  <img
                    src={s.img}
                    alt=""
                    style={{
                      width: 46,
                      height: 46,
                      borderRadius: 6,
                      objectFit: 'cover'
                    }}
                  />
                ) : (
                  <div
                    className="icon-tile"
                    style={{ width: 46, height: 46 }}
                  >
                    <Icon name="server" size={20} />
                  </div>
                )}
                <div className="grow">
                  <div
                    className="title"
                    style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                  >
                    {s.name}
                    {active && (
                      <span
                        className="pill"
                        style={{
                          background: 'var(--accent-soft)',
                          color: 'var(--accent)'
                        }}
                      >
                        active
                      </span>
                    )}
                  </div>
                  <div className="sub">
                    {s.ip}:{s.port}
                    {s.cache?.map && ` · ${s.cache.map}`}
                    {wipe > 0 && ` · wiped ${duration(wipe)} ago`}
                  </div>
                </div>
                {active ? (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12.5,
                      color: 'var(--text-dim)'
                    }}
                  >
                    <span
                      className={`dot ${
                        state.connection === 'connected' ? 'on' : 'off'
                      }`}
                    />
                    {state.connection}
                  </span>
                ) : (
                  <button
                    className="btn sm"
                    onClick={() => api.selectServer(s.id)}
                  >
                    Connect
                  </button>
                )}
                {s.url && (
                  <button
                    className="btn ghost sm icon"
                    title="Open server website"
                    onClick={() => api.openExternal(s.url)}
                  >
                    <Icon name="link" size={14} />
                  </button>
                )}
                <button
                  className="btn ghost sm icon"
                  title="Remove"
                  onClick={() => api.removeServer(s.id)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            )
          })
        )}
      </Card>

      <Card title="Rust+ account" icon="steam">
        <div
          style={{
            display: 'flex',
            gap: 12,
            alignItems: 'center',
            marginBottom: 14
          }}
        >
          <div className="icon-tile" style={{ width: 40, height: 40 }}>
            <Icon name="steam" size={20} />
          </div>
          <div className="grow" style={{ flex: 1 }}>
            <div className="title">
              {state.steamId ? `Steam ${state.steamId}` : 'Linked with Rust+'}
            </div>
            <div className="sub">
              <span
                className={`dot ${state.fcmListening ? 'on' : 'off'}`}
                style={{ display: 'inline-block', marginRight: 6 }}
              />
              {state.fcmListening
                ? 'Push listener connected — pairings and alarms arrive live'
                : 'Push listener offline'}
            </div>
          </div>
          <button
            className="btn"
            onClick={async () => {
              const json = await api.exportCredentials()
              if (json) await navigator.clipboard.writeText(json)
            }}
          >
            Copy credentials
          </button>
          <button className="btn danger" onClick={() => api.clearCredentials()}>
            Unlink
          </button>
        </div>
      </Card>

      {adding && (
        <Modal
          title="Add server manually"
          onClose={() => setAdding(false)}
          footer={
            <>
              <button className="btn" onClick={() => setAdding(false)}>
                Cancel
              </button>
              <button className="btn primary" onClick={submit}>
                Add & connect
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0, color: 'var(--text-dim)', fontSize: 13 }}>
            Use this when you already have a player token — for example from a
            server you host, or from another Rust+ tool you have set up.
          </p>
          <div style={{ display: 'grid', gap: 12 }}>
            <Field label="Name">
              <input
                className="input"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <div className="grid cols-2">
              <Field label="IP / host">
                <input
                  className="input"
                  value={form.ip}
                  onChange={(e) => setForm({ ...form, ip: e.target.value })}
                />
              </Field>
              <Field label="App port" hint="server.cfg app.port, default 28082">
                <input
                  className="input"
                  value={form.port}
                  onChange={(e) => setForm({ ...form, port: e.target.value })}
                />
              </Field>
            </div>
            <Field label="Steam ID (playerId)">
              <input
                className="input"
                value={form.playerId}
                onChange={(e) =>
                  setForm({ ...form, playerId: e.target.value })
                }
              />
            </Field>
            <Field label="Player token">
              <input
                className="input"
                value={form.playerToken}
                onChange={(e) =>
                  setForm({ ...form, playerToken: e.target.value })
                }
              />
            </Field>
            {error && (
              <span style={{ color: 'var(--red)', fontSize: 13 }}>{error}</span>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
