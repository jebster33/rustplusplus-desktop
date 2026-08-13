import React, { useMemo, useState } from 'react'
import { api, useApp } from '../state'
import { Icon, eventIcon } from '../components/Icon'
import { Card, Empty, timeAgo } from '../components/ui'
import { CATEGORIES } from '@shared/catalog'
import type { EventCategory } from '@shared/types'

export function Events() {
  const { state, now } = useApp()
  const [filter, setFilter] = useState<EventCategory | 'all'>('all')
  const [query, setQuery] = useState('')

  const events = useMemo(() => {
    const q = query.trim().toLowerCase()
    return state.events.filter((e) => {
      if (filter !== 'all' && e.category !== filter) return false
      if (!q) return true
      return (
        e.title.toLowerCase().includes(q) ||
        e.body.toLowerCase().includes(q) ||
        (e.location ?? '').toLowerCase().includes(q)
      )
    })
  }, [state.events, filter, query])

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: state.events.length }
    for (const e of state.events) map[e.category] = (map[e.category] ?? 0) + 1
    return map
  }, [state.events])

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Event feed</h1>
          <p>Everything Rust++ has seen on this server, newest first.</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => api.markEventsRead()}>
            <Icon name="check" size={15} />
            Mark read
          </button>
          <button className="btn danger" onClick={() => api.clearEvents()}>
            <Icon name="trash" size={15} />
            Clear
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          gap: 8,
          marginBottom: 16,
          flexWrap: 'wrap',
          alignItems: 'center'
        }}
      >
        <button
          className={`chip${filter === 'all' ? ' active' : ''}`}
          onClick={() => setFilter('all')}
        >
          All <span style={{ opacity: 0.6 }}>{counts.all ?? 0}</span>
        </button>
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            className={`chip${filter === c.id ? ' active' : ''}`}
            onClick={() => setFilter(c.id)}
          >
            <Icon name={eventIcon(c.icon)} size={13} />
            {c.label}
            <span style={{ opacity: 0.6 }}>{counts[c.id] ?? 0}</span>
          </button>
        ))}
        <div style={{ marginLeft: 'auto', position: 'relative', width: 220 }}>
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
            placeholder="Search events…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <Card bodyClass="">
        {events.length === 0 ? (
          <Empty icon="feed" title="Nothing here yet">
            Events appear as they happen. Choose which ones alert you on the
            Notifications page.
          </Empty>
        ) : (
          events.map((e) => (
            <div
              className={`feed-item${e.read ? '' : ' unread'}`}
              key={e.id}
            >
              <div
                className="icon-tile"
                style={{ background: `${e.color}1f`, color: e.color }}
              >
                <Icon name={eventIcon(e.icon)} size={17} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                  {e.title}
                </div>
                <div
                  style={{
                    fontSize: 12.5,
                    color: 'var(--text-dim)',
                    marginTop: 2,
                    lineHeight: 1.45
                  }}
                >
                  {e.body}
                </div>
              </div>
              <span className="when">{timeAgo(e.time, now)}</span>
            </div>
          ))
        )}
      </Card>
    </>
  )
}
