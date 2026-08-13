import React, { useState } from 'react'
import { api, useApp } from '../state'
import { Icon } from '../components/Icon'
import { Modal } from '../components/ui'

const STEPS = [
  {
    key: 'fcm',
    title: 'Register a push device',
    desc: 'Rust++ registers itself with Google FCM exactly like the Rust+ phone app does, so Facepunch can push pairing, alarm and death notifications to your PC.'
  },
  {
    key: 'steam',
    title: 'Sign in with Steam',
    desc: 'A Facepunch login window opens. Nothing is typed or stored by Rust++ — the token comes straight back from companion-rust.facepunch.com.'
  },
  {
    key: 'register',
    title: 'Link the push token',
    desc: 'Your push token is registered with the Rust companion API so this PC shows up as one of your Rust+ devices.'
  },
  {
    key: 'done',
    title: 'Pair your server in game',
    desc: 'In Rust, press Esc → Rust+ → Pair With Server. Smart Switches, Alarms and Storage Monitors pair the same way from the in-game device menu.'
  }
] as const

const ORDER = ['idle', 'fcm', 'expo', 'steam', 'register', 'done']

export function Setup() {
  const { pairing } = useApp()
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [json, setJson] = useState('')
  const [error, setError] = useState<string | null>(null)

  const currentIndex = ORDER.indexOf(pairing.step === 'expo' ? 'fcm' : pairing.step)

  const start = async () => {
    setBusy(true)
    setError(null)
    const res = await api.startPairing()
    if (!res.ok) setError(res.error ?? 'Pairing failed')
    setBusy(false)
  }

  const doImport = async () => {
    const res = await api.importCredentials(json)
    if (res.ok) {
      setImporting(false)
    } else {
      setError(res.error ?? 'Import failed')
    }
  }

  return (
    <div className="setup">
      <div className="setup-panel">
        <div className="setup-logo">
          Rust<span className="plus">++</span>
        </div>
        <p style={{ color: 'var(--text-dim)', margin: '0 0 4px', fontSize: 14 }}>
          The Rust+ companion app for your desktop — with the notifications the
          phone app never gave you.
        </p>

        <div className="step-list">
          {STEPS.map((step, i) => {
            const stepIndex = ORDER.indexOf(step.key)
            const done = currentIndex > stepIndex
            const active = currentIndex === stepIndex
            return (
              <div
                key={step.key}
                className={`step${active ? ' active' : ''}${done ? ' done' : ''}`}
              >
                <span className="num">
                  {done ? <Icon name="check" size={12} /> : i + 1}
                </span>
                <div>
                  <div className="st">{step.title}</div>
                  <div className="sd">{step.desc}</div>
                </div>
              </div>
            )
          })}
        </div>

        {pairing.step !== 'idle' && pairing.step !== 'error' && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 9,
              color: 'var(--text-dim)',
              fontSize: 13,
              marginBottom: 14
            }}
          >
            {pairing.step !== 'done' && (
              <Icon name="refresh" size={14} className="spin" />
            )}
            {pairing.message}
          </div>
        )}

        {(error || pairing.step === 'error') && (
          <div
            style={{
              background: 'rgba(226,87,76,0.1)',
              border: '1px solid rgba(226,87,76,0.35)',
              color: 'var(--red)',
              padding: '10px 14px',
              borderRadius: 8,
              fontSize: 13,
              marginBottom: 14,
              textAlign: 'left'
            }}
          >
            {error ?? pairing.message}
          </div>
        )}

        <div
          style={{ display: 'flex', gap: 10, justifyContent: 'center' }}
        >
          <button className="btn primary" onClick={start} disabled={busy}>
            <Icon name="steam" size={16} />
            {busy ? 'Pairing…' : 'Pair with Rust+'}
          </button>
          <button className="btn" onClick={() => setImporting(true)}>
            <Icon name="link" size={15} />
            Import credentials
          </button>
        </div>

        <p
          style={{
            color: 'var(--text-faint)',
            fontSize: 12,
            marginTop: 20,
            lineHeight: 1.6
          }}
        >
          Rust++ talks to Facepunch's official companion API — the same one the
          Rust+ app uses. It is read/control only through endpoints Rust+
          already exposes, and never touches the game client.
        </p>
      </div>

      {importing && (
        <Modal
          title="Import existing credentials"
          onClose={() => setImporting(false)}
          footer={
            <>
              <button className="btn" onClick={() => setImporting(false)}>
                Cancel
              </button>
              <button className="btn primary" onClick={doImport}>
                Import
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0, color: 'var(--text-dim)', fontSize: 13 }}>
            Already registered a Rust+ push device elsewhere? Paste that
            credentials file here. It needs at least{' '}
            <code>gcm.androidId</code> and <code>gcm.securityToken</code>.
          </p>
          <textarea
            className="input"
            rows={10}
            spellCheck={false}
            value={json}
            onChange={(e) => setJson(e.target.value)}
            placeholder='{ "fcm_credentials": { "gcm": { "androidId": "…", "securityToken": "…" } } }'
            style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
          />
        </Modal>
      )}
    </div>
  )
}
