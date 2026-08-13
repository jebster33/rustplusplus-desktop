import React, { useEffect, useRef, useState } from 'react'
import { api, useApp } from '../state'
import { Icon } from '../components/Icon'
import { Empty, duration, timeAgo } from '../components/ui'
import { gridFromCoords } from '@shared/catalog'

export function Team() {
  const { state, now } = useApp()
  const [draft, setDraft] = useState('')
  const logRef = useRef<HTMLDivElement>(null)
  const server = state.servers.find((s) => s.id === state.activeServerId)
  const mapSize = state.info?.mapSize ?? 0

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [state.chat.length])

  const send = async () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    await api.sendTeamMessage(text)
  }

  const members = [...(state.team?.members ?? [])].sort((a, b) => {
    if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1
    if (a.isLeader !== b.isLeader) return a.isLeader ? -1 : 1
    return a.name.localeCompare(b.name)
  })

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr 380px',
        height: '100%',
        minHeight: 0
      }}
    >
      <div style={{ overflowY: 'auto', padding: '22px 24px 30px' }}>
        <div className="page-head">
          <div>
            <h1>Team</h1>
            <p>
              {members.filter((m) => m.isOnline).length} online ·{' '}
              {members.filter((m) => m.isAlive).length} alive
            </p>
          </div>
        </div>

        {members.length === 0 ? (
          <div className="card">
            <Empty icon="team" title="You're not in a team">
              Team member positions, AFK state and deaths show up here once you
              join or create a team in game.
            </Empty>
          </div>
        ) : (
          <div className="grid cols-2">
            {members.map((m) => {
              const grid = gridFromCoords(m.x, m.y, mapSize)
              const isSelf = m.steamId === server?.playerId
              return (
                <div className="card" key={m.steamId}>
                  <div
                    className="card-body"
                    style={{ display: 'flex', gap: 13, alignItems: 'center' }}
                  >
                    <div
                      className="icon-tile"
                      style={{
                        width: 42,
                        height: 42,
                        background: m.isAlive
                          ? 'rgba(108,191,106,0.12)'
                          : 'rgba(226,87,76,0.12)',
                        color: m.isAlive ? 'var(--green)' : 'var(--red)'
                      }}
                    >
                      <Icon name={m.isAlive ? 'team' : 'skull'} size={20} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 7,
                          fontWeight: 600
                        }}
                      >
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {m.name}
                        </span>
                        {m.isLeader && (
                          <Icon
                            name="crown"
                            size={14}
                            style={{ color: 'var(--yellow)' }}
                          />
                        )}
                        {isSelf && <span className="pill">you</span>}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--text-faint)',
                          marginTop: 3,
                          display: 'flex',
                          gap: 8,
                          flexWrap: 'wrap'
                        }}
                      >
                        <span
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5
                          }}
                        >
                          <span
                            className={`dot ${
                              m.isOnline ? (m.isAfk ? 'warn' : 'on') : 'off'
                            }`}
                          />
                          {m.isOnline
                            ? m.isAfk
                              ? `AFK ${duration(m.afkSeconds)}`
                              : 'Online'
                            : 'Offline'}
                        </span>
                        <span>{grid ?? 'Ocean'}</span>
                        {!m.isAlive && m.deathTime > 0 && (
                          <span>died {timeAgo(m.deathTime * 1000, now)}</span>
                        )}
                      </div>
                    </div>
                    {!m.isLeader && (
                      <button
                        className="btn ghost sm"
                        title="Promote to team leader"
                        onClick={() => api.promoteToLeader(m.steamId)}
                      >
                        <Icon name="crown" size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <aside
        style={{
          borderLeft: '1px solid var(--line-soft)',
          background: 'var(--bg-1)',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0
        }}
      >
        <div className="card-head">
          <Icon name="chat" size={15} style={{ opacity: 0.7 }} />
          <h2>Team chat</h2>
        </div>
        <div className="chat-log" ref={logRef}>
          {state.chat.length === 0 && (
            <span style={{ color: 'var(--text-faint)', fontSize: 13 }}>
              No messages yet. Anything you send here shows up in in-game team
              chat.
            </span>
          )}
          {state.chat.map((m, i) => (
            <div className="chat-line" key={`${m.time}-${i}`}>
              <span className="who" style={{ color: m.color || undefined }}>
                {m.name}
              </span>
              {m.message}
              <span className="ts">
                {new Date(m.time).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </span>
            </div>
          ))}
        </div>
        <div className="chat-input">
          <input
            className="input"
            placeholder="Message team…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            disabled={state.connection !== 'connected'}
          />
          <button
            className="btn primary"
            onClick={send}
            disabled={state.connection !== 'connected' || !draft.trim()}
          >
            Send
          </button>
        </div>
      </aside>
    </div>
  )
}
