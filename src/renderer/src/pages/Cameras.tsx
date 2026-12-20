import React, { useEffect, useRef, useState } from 'react'
import { api, useApp } from '../state'
import type { CameraFrame } from '../api'
import { Icon } from '../components/Icon'
import { Empty } from '../components/ui'
import type { CameraEntity } from '@shared/types'

/** Button bits from Rust+'s camera input message. */
const BTN = {
  forward: 2,
  backward: 4,
  left: 8,
  right: 16,
  jump: 32,
  duck: 64,
  sprint: 128,
  fire: 1024
}

const KEYS: Record<string, number> = {
  KeyW: BTN.forward,
  KeyS: BTN.backward,
  KeyA: BTN.left,
  KeyD: BTN.right,
  Space: BTN.jump,
  ControlLeft: BTN.duck,
  ShiftLeft: BTN.sprint
}

/** How often held keys and mouse movement are sent while a camera is live. */
const INPUT_MS = 100

export function Cameras() {
  const { state } = useApp()
  const cams = state.cameras.filter((c) => c.serverId === state.activeServerId)
  const active = state.activeCamera
  const connected = state.connection === 'connected'

  const [newId, setNewId] = useState('')
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [entities, setEntities] = useState<CameraEntity[]>([])
  const [fps, setFps] = useState(0)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const latest = useRef<CameraFrame | null>(null)
  const frames = useRef(0)

  // Close the feed when leaving the page so the server stops sending frames.
  useEffect(() => () => void api.closeCamera(), [])

  useEffect(() => api.onCameraEntities(setEntities), [])

  // Draw the newest frame once per animation frame; older ones are dropped.
  useEffect(() => {
    let raf = 0
    const draw = () => {
      const f = latest.current
      const c = canvasRef.current
      if (f && c) {
        latest.current = null
        if (c.width !== f.width || c.height !== f.height) {
          c.width = f.width
          c.height = f.height
        }
        const ctx = c.getContext('2d')
        if (ctx && f.rgba.length === f.width * f.height * 4) {
          ctx.putImageData(new ImageData(f.rgba, f.width, f.height), 0, 0)
        }
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    const t = window.setInterval(() => {
      setFps(frames.current)
      frames.current = 0
    }, 1000)
    return () => {
      cancelAnimationFrame(raf)
      window.clearInterval(t)
    }
  }, [])

  const open = async (cameraId: string) => {
    setError(null)
    setEntities([])
    const res = await api.openCamera(cameraId, (frame) => {
      latest.current = frame
      frames.current += 1
    })
    if (!res.ok) setError(res.error ?? 'Could not open that camera.')
  }

  const add = async () => {
    const id = newId.trim()
    if (!id) return
    const res = await api.saveCamera(id, newName.trim())
    if (!res.ok) {
      setError(res.error ?? 'Could not save that camera.')
      return
    }
    setNewId('')
    setNewName('')
    if (connected) open(id)
  }

  const shownError = error ?? state.cameraError ?? null

  return (
    <div className="map-page">
      <CameraStage
        canvasRef={canvasRef}
        live={active?.status === 'live'}
        connecting={active?.status === 'connecting'}
        canMove={!!active?.canMove}
        canLook={!!active?.canLook}
        canFire={!!active?.canFire}
      >
        {!active && (
          <div className="cam-empty">
            <Empty icon="camera" title="No camera open">
              {connected
                ? 'Pick a saved camera on the right, or add one by its in-game identifier.'
                : 'Connect to a server to watch its cameras.'}
            </Empty>
          </div>
        )}
        {active && (
          <div className="map-hud">
            <span className="glass">
              <strong style={{ color: 'var(--text)' }}>{active.cameraId}</strong>
              {active.status === 'live'
                ? ` · ${active.width}×${active.height} · ${fps} fps`
                : ' · connecting…'}
            </span>
            {active.status === 'live' && (active.canMove || active.canLook) && (
              <span className="glass">
                {active.canMove && 'WASD to move · '}
                {active.canLook && 'drag to look'}
                {active.canFire && ' · right click to fire'}
              </span>
            )}
          </div>
        )}
      </CameraStage>

      <aside className="map-side">
        <div className="layer-toggles">
          <input
            className="input"
            placeholder="Camera ID, for example DOME1"
            value={newId}
            maxLength={64}
            onChange={(e) => setNewId(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
          />
          <input
            className="input"
            placeholder="Name (optional)"
            value={newName}
            maxLength={64}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
          />
          <button className="btn primary sm" onClick={add} disabled={!newId.trim()}>
            <Icon name="plus" size={13} />
            Save camera
          </button>
          {shownError && (
            <div style={{ fontSize: 12, color: 'var(--red)' }}>{shownError}</div>
          )}
          <div style={{ fontSize: 11.5, color: 'var(--text-faint)', lineHeight: 1.5 }}>
            Rust Premium cameras stream at a higher resolution. Rust++ draws
            whatever size the server sends.
          </div>
        </div>

        <div className="card-head" style={{ borderTop: 0, background: 'transparent' }}>
          <h2>Saved cameras</h2>
          {active && (
            <button className="btn ghost sm" onClick={() => api.closeCamera()}>
              Close feed
            </button>
          )}
        </div>
        <div className="scroll-y" style={{ flex: 1 }}>
          {cams.length === 0 && (
            <div style={{ padding: 14, fontSize: 12.5, color: 'var(--text-faint)' }}>
              No cameras saved for this server yet.
            </div>
          )}
          {cams.map((c) => {
            const isOpen = active?.cameraId === c.cameraId
            return (
              <div className="row" key={c.cameraId}>
                <Icon
                  name="camera"
                  size={16}
                  style={{ color: isOpen ? 'var(--accent)' : undefined }}
                />
                <div className="grow">
                  <div className="title">{c.name || c.cameraId}</div>
                  <div className="sub mono">{c.cameraId}</div>
                </div>
                <button
                  className="btn sm"
                  disabled={!connected}
                  onClick={() => (isOpen ? api.closeCamera() : open(c.cameraId))}
                >
                  {isOpen ? 'Close' : 'Watch'}
                </button>
                <button
                  className="btn ghost sm icon"
                  title="Remove"
                  onClick={() => api.removeCamera(c.cameraId)}
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
            )
          })}

          {active?.status === 'live' && (
            <>
              <div className="card-head" style={{ background: 'transparent' }}>
                <h2>In view</h2>
              </div>
              {entities.length === 0 ? (
                <div style={{ padding: 14, fontSize: 12.5, color: 'var(--text-faint)' }}>
                  No players in view.
                </div>
              ) : (
                entities
                  .filter((e) => e.kind === 'player')
                  .map((e) => (
                    <div className="row" key={e.entityId}>
                      <Icon name="eye" size={15} />
                      <div className="grow">
                        <div className="title">{e.name || 'Unknown player'}</div>
                      </div>
                      <span className="mono" style={{ fontSize: 12 }}>
                        {Math.round(e.distance)} m
                      </span>
                    </div>
                  ))
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  )
}

function CameraStage({
  canvasRef,
  live,
  connecting,
  canMove,
  canLook,
  canFire,
  children
}: {
  canvasRef: React.RefObject<HTMLCanvasElement>
  live: boolean
  connecting: boolean
  canMove: boolean
  canLook: boolean
  canFire: boolean
  children: React.ReactNode
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const held = useRef(0)
  const look = useRef({ dx: 0, dy: 0 })
  const dragging = useRef(false)
  const sentIdle = useRef(true)

  // Keyboard: only while the stage has focus, so typing in the side panel is safe.
  useEffect(() => {
    const el = stageRef.current
    if (!el || !live) return
    const down = (e: KeyboardEvent) => {
      const bit = KEYS[e.code]
      if (!bit) return
      if (!canMove && bit !== BTN.duck && bit !== BTN.sprint) return
      e.preventDefault()
      held.current |= bit
    }
    const up = (e: KeyboardEvent) => {
      const bit = KEYS[e.code]
      if (bit) held.current &= ~bit
    }
    const blur = () => {
      held.current = 0
      dragging.current = false
    }
    el.addEventListener('keydown', down)
    el.addEventListener('keyup', up)
    el.addEventListener('blur', blur)
    return () => {
      el.removeEventListener('keydown', down)
      el.removeEventListener('keyup', up)
      el.removeEventListener('blur', blur)
      held.current = 0
    }
  }, [live, canMove])

  // Send input at a steady rate while anything is held or moving.
  useEffect(() => {
    if (!live) return
    const t = window.setInterval(() => {
      const { dx, dy } = look.current
      look.current = { dx: 0, dy: 0 }
      const buttons = held.current
      if (buttons === 0 && dx === 0 && dy === 0) {
        if (!sentIdle.current) {
          sentIdle.current = true
          api.cameraInput(0, 0, 0)
        }
        return
      }
      sentIdle.current = false
      api.cameraInput(buttons, dx, -dy)
    }, INPUT_MS)
    return () => window.clearInterval(t)
  }, [live])

  return (
    <div
      ref={stageRef}
      className={`map-stage cam-stage${live ? ' live' : ''}`}
      tabIndex={0}
      onPointerDown={(e) => {
        stageRef.current?.focus()
        if (!live) return
        if (e.button === 2 && canFire) {
          held.current |= BTN.fire
          return
        }
        if (e.button === 0 && canLook) {
          dragging.current = true
          ;(e.target as Element).setPointerCapture?.(e.pointerId)
        }
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return
        look.current.dx += e.movementX * 0.15
        look.current.dy += e.movementY * 0.15
      }}
      onPointerUp={(e) => {
        if (e.button === 2) held.current &= ~BTN.fire
        if (e.button === 0) dragging.current = false
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={canvasRef} className={live || connecting ? '' : 'hidden'} />
      {children}
    </div>
  )
}
