import React from 'react'
import { Icon, type IconName } from './Icon'

export function Toggle({
  checked,
  onChange,
  disabled,
  small,
  title
}: {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  small?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      className={`toggle${checked ? ' on' : ''}${small ? ' sm' : ''}`}
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
    />
  )
}

export function Check({
  checked,
  onChange,
  disabled,
  title
}: {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      className={`check${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
    >
      <Icon name="check" size={13} />
    </button>
  )
}

export function Card({
  title,
  icon,
  right,
  children,
  bodyClass,
  style
}: {
  title?: string
  icon?: IconName
  right?: React.ReactNode
  children: React.ReactNode
  bodyClass?: string
  style?: React.CSSProperties
}) {
  return (
    <section className="card" style={style}>
      {title && (
        <header className="card-head">
          {icon && <Icon name={icon} size={15} style={{ opacity: 0.7 }} />}
          <h2>{title}</h2>
          {right && <div className="right">{right}</div>}
        </header>
      )}
      <div className={bodyClass ?? 'card-body'}>{children}</div>
    </section>
  )
}

export function Stat({
  label,
  value,
  sub,
  icon,
  color
}: {
  label: string
  value: React.ReactNode
  sub?: React.ReactNode
  icon?: IconName
  color?: string
}) {
  return (
    <div className="stat">
      {icon && (
        <Icon name={icon} size={40} className="glyph" style={{ color }} />
      )}
      <span className="k">{label}</span>
      <span className="v" style={color ? { color } : undefined}>
        {value}
      </span>
      {sub && <span className="s">{sub}</span>}
    </div>
  )
}

export function Empty({
  icon = 'bell',
  title,
  children,
  action
}: {
  icon?: IconName
  title: string
  children?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="empty">
      <Icon name={icon} size={38} style={{ opacity: 0.35 }} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action && <div style={{ marginTop: 16 }}>{action}</div>}
    </div>
  )
}

export function Field({
  label,
  children,
  hint
}: {
  label: string
  children: React.ReactNode
  hint?: string
}) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {hint && (
        <span style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>
          {hint}
        </span>
      )}
    </div>
  )
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  format
}: {
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  format?: (v: number) => string
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ flex: 1, accentColor: 'var(--accent)' }}
      />
      <span
        className="mono"
        style={{ width: 62, textAlign: 'right', color: 'var(--text-dim)' }}
      >
        {format ? format(value) : value}
      </span>
    </div>
  )
}

export function SettingRow({
  title,
  desc,
  children
}: {
  title: string
  desc?: string
  children: React.ReactNode
}) {
  return (
    <div className="row" style={{ padding: '13px 0' }}>
      <div className="grow">
        <div className="title">{title}</div>
        {desc && <div className="sub">{desc}</div>}
      </div>
      <div style={{ minWidth: 180, display: 'flex', justifyContent: 'flex-end' }}>
        {children}
      </div>
    </div>
  )
}

export function Modal({
  title,
  onClose,
  children,
  footer
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <header className="card-head">
          <h2>{title}</h2>
          <div className="right">
            <button className="btn ghost sm icon" onClick={onClose}>
              <Icon name="x" size={14} />
            </button>
          </div>
        </header>
        <div className="card-body">{children}</div>
        {footer && (
          <div
            style={{
              padding: '12px 16px',
              borderTop: '1px solid var(--line-soft)',
              display: 'flex',
              gap: 8,
              justifyContent: 'flex-end'
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

export function timeAgo(ts: number, now: number) {
  const s = Math.max(0, Math.floor((now - ts) / 1000))
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

export function countdown(endsAt: number, now: number) {
  const ms = endsAt - now
  if (ms <= 0) return '00:00'
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export function duration(seconds: number) {
  if (seconds <= 0) return '—'
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

export function gameClock(time: number) {
  const h = Math.floor(time)
  const m = Math.floor((time - h) * 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
