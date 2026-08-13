import React, { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DeathMarker,
  MapMarker,
  MapMeta,
  Settings,
  TeamMember
} from '@shared/types'
import { GRID_DIAMETER, gridFromCoords } from '@shared/catalog'

export interface MapHit {
  kind: 'marker' | 'player' | 'monument' | 'death'
  title: string
  sub?: string
  x: number
  y: number
  marker?: MapMarker
  player?: TeamMember
}

interface Props {
  map: MapMeta
  mapSize: number
  markers: MapMarker[]
  team: TeamMember[]
  deaths: DeathMarker[]
  settings: Settings
  selfSteamId?: string
  focus?: { x: number; y: number; nonce: number } | null
  onSelect?: (hit: MapHit | null) => void
}

const COLORS = {
  cargo: '#4f9bd9',
  heli: '#e2574c',
  ch47: '#9b83e0',
  crate: '#d9a441',
  explosion: '#ff7043',
  vending: '#6cbf6a',
  player: '#4f9bd9',
  self: '#f2c14b',
  leader: '#f0803c',
  dead: '#8a8f98',
  death: '#cf3c3c',
  monument: 'rgba(236, 230, 223, 0.72)'
}

export function MapView({
  map,
  mapSize,
  markers,
  team,
  deaths,
  settings,
  selfSteamId,
  focus,
  onSelect
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [imgReady, setImgReady] = useState(false)
  const view = useRef({ x: 0, y: 0, zoom: 1, initialised: false })
  const drag = useRef<{ active: boolean; sx: number; sy: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [hover, setHover] = useState<{
    hit: MapHit
    px: number
    py: number
  } | null>(null)
  const hitsRef = useRef<{ hit: MapHit; cx: number; cy: number; r: number }[]>([])
  const rafRef = useRef(0)

  /* ---------------- image ---------------- */
  useEffect(() => {
    if (!map.imageDataUrl) return
    const img = new Image()
    img.onload = () => {
      imgRef.current = img
      setImgReady(true)
      view.current.initialised = false
      requestDraw()
    }
    img.src = map.imageDataUrl
  }, [map.imageDataUrl])

  /* ---------------- coordinate helpers ---------------- */

  /** world units -> map image pixels */
  const worldToImage = useCallback(
    (wx: number, wy: number) => {
      const span = mapSize + map.oceanMargin * 2
      const scale = map.width / (span || 1)
      return {
        ix: (wx + map.oceanMargin) * scale,
        iy: map.height - (wy + map.oceanMargin) * scale
      }
    },
    [map.width, map.height, map.oceanMargin, mapSize]
  )

  const imageToWorld = useCallback(
    (ix: number, iy: number) => {
      const span = mapSize + map.oceanMargin * 2
      const scale = map.width / (span || 1)
      return {
        wx: ix / scale - map.oceanMargin,
        wy: (map.height - iy) / scale - map.oceanMargin
      }
    },
    [map.width, map.height, map.oceanMargin, mapSize]
  )

  /* ---------------- drawing ---------------- */

  const requestDraw = () => {
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => draw())
  }

  const draw = () => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    const img = imgRef.current
    if (!canvas || !wrap || !img) return

    const dpr = window.devicePixelRatio || 1
    const cw = wrap.clientWidth
    const ch = wrap.clientHeight
    if (canvas.width !== cw * dpr || canvas.height !== ch * dpr) {
      canvas.width = cw * dpr
      canvas.height = ch * dpr
    }
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cw, ch)

    // fit on first paint
    if (!view.current.initialised && img.width) {
      const fit = Math.min(cw / img.width, ch / img.height) * 0.96
      view.current = {
        zoom: fit,
        x: (cw - img.width * fit) / 2,
        y: (ch - img.height * fit) / 2,
        initialised: true
      }
    }

    const { x, y, zoom } = view.current
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(zoom, zoom)

    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0)

    const hits: typeof hitsRef.current = []
    const px = (n: number) => n / zoom // keep strokes screen-constant

    /* grid */
    if (settings.mapShowGrid && mapSize > 0) {
      const cells = Math.floor(mapSize / GRID_DIAMETER)
      ctx.lineWidth = px(1)
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)'
      ctx.font = `${px(11)}px ${getComputedStyle(document.body).fontFamily}`
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)'
      ctx.textBaseline = 'top'
      for (let c = 0; c <= cells + 1; c++) {
        const wx = Math.min(c * GRID_DIAMETER, mapSize)
        const a = worldToImage(wx, 0)
        const b = worldToImage(wx, mapSize)
        ctx.beginPath()
        ctx.moveTo(a.ix, a.iy)
        ctx.lineTo(b.ix, b.iy)
        ctx.stroke()
        if (c <= cells && zoom > 0.35) {
          const label = gridFromCoords(
            c * GRID_DIAMETER + 1,
            mapSize - 1,
            mapSize
          )
          if (label) {
            ctx.fillText(
              label.replace(/\d+$/, ''),
              a.ix + px(4),
              b.iy + px(3)
            )
          }
        }
      }
      for (let r = 0; r <= cells + 1; r++) {
        const wy = Math.max(mapSize - r * GRID_DIAMETER, 0)
        const a = worldToImage(0, wy)
        const b = worldToImage(mapSize, wy)
        ctx.beginPath()
        ctx.moveTo(a.ix, a.iy)
        ctx.lineTo(b.ix, b.iy)
        ctx.stroke()
        if (r <= cells && zoom > 0.35) {
          ctx.fillText(String(r), a.ix + px(4), a.iy + px(3))
        }
      }
    }

    /* monuments */
    if (settings.mapShowMonuments && zoom > 0.28) {
      ctx.font = `600 ${px(11)}px ${getComputedStyle(document.body).fontFamily}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const mon of map.monuments) {
        if (!mon.name || mon.name === 'cave' || mon.token.startsWith('cave'))
          continue
        const { ix, iy } = worldToImage(mon.x, mon.y)
        ctx.lineWidth = px(3)
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)'
        ctx.strokeText(mon.name, ix, iy)
        ctx.fillStyle = COLORS.monument
        ctx.fillText(mon.name, ix, iy)
        hits.push({
          hit: {
            kind: 'monument',
            title: mon.name,
            sub: gridFromCoords(mon.x, mon.y, mapSize) ?? undefined,
            x: mon.x,
            y: mon.y
          },
          cx: ix,
          cy: iy,
          r: px(14)
        })
      }
      ctx.textAlign = 'start'
    }

    /* map events */
    if (settings.mapShowEvents) {
      for (const m of markers) {
        if (m.type === 'Player') continue
        if (m.type === 'VendingMachine' && !settings.mapShowVending) continue
        const { ix, iy } = worldToImage(m.x, m.y)
        const color = markerColor(m.type)
        const r = px(m.type === 'VendingMachine' ? 5 : 9)

        if (
          settings.mapShowRadius &&
          m.radius &&
          m.radius > 0 &&
          m.type !== 'VendingMachine'
        ) {
          const span = mapSize + map.oceanMargin * 2
          const s = map.width / (span || 1)
          ctx.beginPath()
          ctx.arc(ix, iy, m.radius * s, 0, Math.PI * 2)
          ctx.fillStyle = hexA(color, 0.1)
          ctx.fill()
          ctx.lineWidth = px(1)
          ctx.strokeStyle = hexA(color, 0.4)
          ctx.stroke()
        }

        drawMarker(ctx, m.type, ix, iy, r, color, px)

        hits.push({
          hit: {
            kind: 'marker',
            title: markerTitle(m),
            sub: [m.location, gridFromCoords(m.x, m.y, mapSize)]
              .filter(Boolean)
              .join(' · '),
            x: m.x,
            y: m.y,
            marker: m
          },
          cx: ix,
          cy: iy,
          r: r + px(4)
        })
      }
    }

    /* death markers */
    if (settings.mapShowDeaths) {
      for (const d of deaths) {
        const { ix, iy } = worldToImage(d.x, d.y)
        const s = px(7)
        ctx.lineWidth = px(2.6)
        ctx.strokeStyle = 'rgba(0,0,0,0.6)'
        cross(ctx, ix, iy, s + px(0.6))
        ctx.strokeStyle = COLORS.death
        ctx.lineWidth = px(2)
        cross(ctx, ix, iy, s)
        hits.push({
          hit: {
            kind: 'death',
            title: `${d.name} died here`,
            sub: gridFromCoords(d.x, d.y, mapSize) ?? undefined,
            x: d.x,
            y: d.y
          },
          cx: ix,
          cy: iy,
          r: s + px(4)
        })
      }
    }

    /* team */
    if (settings.mapShowTeam) {
      for (const p of team) {
        const { ix, iy } = worldToImage(p.x, p.y)
        const isSelf = p.steamId === selfSteamId
        const color = !p.isAlive
          ? COLORS.dead
          : isSelf
            ? COLORS.self
            : p.isLeader
              ? COLORS.leader
              : COLORS.player
        const r = px(6)

        ctx.beginPath()
        ctx.arc(ix, iy, r, 0, Math.PI * 2)
        ctx.fillStyle = color
        ctx.fill()
        ctx.lineWidth = px(1.8)
        ctx.strokeStyle = 'rgba(0,0,0,0.8)'
        ctx.stroke()

        if (!p.isOnline) {
          ctx.beginPath()
          ctx.arc(ix, iy, r + px(3), 0, Math.PI * 2)
          ctx.setLineDash([px(3), px(3)])
          ctx.strokeStyle = hexA('#ffffff', 0.35)
          ctx.stroke()
          ctx.setLineDash([])
        }

        if (zoom > 0.4) {
          ctx.font = `600 ${px(11)}px ${getComputedStyle(document.body).fontFamily}`
          ctx.textAlign = 'center'
          ctx.lineWidth = px(3)
          ctx.strokeStyle = 'rgba(0,0,0,0.8)'
          ctx.strokeText(p.name, ix, iy - r - px(5))
          ctx.fillStyle = '#fff'
          ctx.fillText(p.name, ix, iy - r - px(5))
          ctx.textAlign = 'start'
        }

        hits.push({
          hit: {
            kind: 'player',
            title: p.name,
            sub: `${p.isAlive ? 'Alive' : 'Dead'} · ${
              p.isOnline ? (p.isAfk ? 'AFK' : 'Online') : 'Offline'
            } · ${gridFromCoords(p.x, p.y, mapSize) ?? '—'}`,
            x: p.x,
            y: p.y,
            player: p
          },
          cx: ix,
          cy: iy,
          r: r + px(4)
        })
      }
    }

    ctx.restore()
    hitsRef.current = hits
  }

  useEffect(() => {
    requestDraw()
  }, [markers, team, deaths, settings, imgReady, mapSize])

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const ro = new ResizeObserver(() => requestDraw())
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  /* focus request (from timers / events lists) */
  useEffect(() => {
    if (!focus || !wrapRef.current || !imgRef.current) return
    const wrap = wrapRef.current
    const { ix, iy } = worldToImage(focus.x, focus.y)
    const zoom = Math.max(view.current.zoom, 1.6)
    view.current = {
      zoom,
      x: wrap.clientWidth / 2 - ix * zoom,
      y: wrap.clientHeight / 2 - iy * zoom,
      initialised: true
    }
    requestDraw()
  }, [focus?.nonce])

  /* ---------------- interaction ---------------- */

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault()
    const wrap = wrapRef.current!
    const rect = wrap.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
    const v = view.current
    const zoom = Math.min(9, Math.max(0.12, v.zoom * factor))
    const k = zoom / v.zoom
    view.current = {
      ...v,
      zoom,
      x: mx - (mx - v.x) * k,
      y: my - (my - v.y) * k
    }
    requestDraw()
  }

  const onMouseDown = (e: React.MouseEvent) => {
    drag.current = { active: true, sx: e.clientX, sy: e.clientY }
    setDragging(true)
  }

  const onMouseMove = (e: React.MouseEvent) => {
    const wrap = wrapRef.current!
    const rect = wrap.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top

    if (drag.current?.active) {
      const dx = e.clientX - drag.current.sx
      const dy = e.clientY - drag.current.sy
      drag.current.sx = e.clientX
      drag.current.sy = e.clientY
      view.current = {
        ...view.current,
        x: view.current.x + dx,
        y: view.current.y + dy
      }
      setHover(null)
      requestDraw()
      return
    }

    // hit test in image space
    const { x, y, zoom } = view.current
    const ix = (mx - x) / zoom
    const iy = (my - y) / zoom
    let found: MapHit | null = null
    for (let i = hitsRef.current.length - 1; i >= 0; i--) {
      const h = hitsRef.current[i]
      if (Math.hypot(h.cx - ix, h.cy - iy) <= h.r) {
        found = h.hit
        break
      }
    }
    setHover(found ? { hit: found, px: mx, py: my } : null)
  }

  const endDrag = () => {
    drag.current = null
    setDragging(false)
  }

  const onClick = () => {
    if (onSelect) onSelect(hover?.hit ?? null)
  }

  const zoomBy = (factor: number) => {
    const wrap = wrapRef.current!
    const mx = wrap.clientWidth / 2
    const my = wrap.clientHeight / 2
    const v = view.current
    const zoom = Math.min(9, Math.max(0.12, v.zoom * factor))
    const k = zoom / v.zoom
    view.current = {
      ...v,
      zoom,
      x: mx - (mx - v.x) * k,
      y: my - (my - v.y) * k
    }
    requestDraw()
  }

  const reset = () => {
    view.current.initialised = false
    requestDraw()
  }

  const cursorGrid = hover
    ? gridFromCoords(hover.hit.x, hover.hit.y, mapSize)
    : null

  return (
    <div
      ref={wrapRef}
      className={`map-stage${dragging ? ' dragging' : ''}`}
      onWheel={onWheel}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={endDrag}
      onMouseLeave={() => {
        endDrag()
        setHover(null)
      }}
      onClick={onClick}
      onDoubleClick={reset}
    >
      <canvas ref={canvasRef} />

      {hover && (
        <div
          className="map-tooltip"
          style={{
            left: Math.min(hover.px + 14, (wrapRef.current?.clientWidth ?? 0) - 250),
            top: hover.py + 14
          }}
        >
          <div className="tt-title">{hover.hit.title}</div>
          {(hover.hit.sub || cursorGrid) && (
            <div className="tt-sub">{hover.hit.sub || cursorGrid}</div>
          )}
        </div>
      )}

      <div className="map-zoom">
        <button onClick={() => zoomBy(1.3)} title="Zoom in">
          +
        </button>
        <button onClick={() => zoomBy(1 / 1.3)} title="Zoom out">
          −
        </button>
        <button onClick={reset} title="Fit to window">
          ⤢
        </button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */

function markerColor(type: MapMarker['type']) {
  switch (type) {
    case 'CargoShip':
      return COLORS.cargo
    case 'PatrolHelicopter':
      return COLORS.heli
    case 'CH47':
      return COLORS.ch47
    case 'Crate':
      return COLORS.crate
    case 'Explosion':
      return COLORS.explosion
    case 'VendingMachine':
      return COLORS.vending
    default:
      return '#c9c2ba'
  }
}

function markerTitle(m: MapMarker) {
  switch (m.type) {
    case 'CargoShip':
      return 'Cargo Ship'
    case 'PatrolHelicopter':
      return 'Patrol Helicopter'
    case 'CH47':
      return 'Chinook 47'
    case 'Crate':
      return 'Locked Crate'
    case 'Explosion':
      return 'Explosion'
    case 'VendingMachine':
      return m.name || 'Vending Machine'
    default:
      return m.name || m.type
  }
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  type: MapMarker['type'],
  x: number,
  y: number,
  r: number,
  color: string,
  px: (n: number) => number
) {
  ctx.save()
  ctx.lineWidth = px(2)
  ctx.strokeStyle = 'rgba(0,0,0,0.8)'
  ctx.fillStyle = color

  switch (type) {
    case 'CargoShip': {
      // hull
      ctx.beginPath()
      ctx.moveTo(x - r, y - r * 0.5)
      ctx.lineTo(x + r * 0.6, y - r * 0.5)
      ctx.lineTo(x + r, y)
      ctx.lineTo(x + r * 0.6, y + r * 0.5)
      ctx.lineTo(x - r, y + r * 0.5)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      break
    }
    case 'PatrolHelicopter':
    case 'CH47': {
      ctx.beginPath()
      ctx.moveTo(x, y - r)
      ctx.lineTo(x + r * 0.85, y + r * 0.8)
      ctx.lineTo(x, y + r * 0.3)
      ctx.lineTo(x - r * 0.85, y + r * 0.8)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      break
    }
    case 'Crate': {
      ctx.beginPath()
      ctx.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6)
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x - r * 0.8, y)
      ctx.lineTo(x + r * 0.8, y)
      ctx.lineWidth = px(1.4)
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'
      ctx.stroke()
      break
    }
    case 'Explosion': {
      ctx.beginPath()
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        const rad = i % 2 === 0 ? r : r * 0.48
        const pxp = x + Math.cos(a) * rad
        const pyp = y + Math.sin(a) * rad
        i === 0 ? ctx.moveTo(pxp, pyp) : ctx.lineTo(pxp, pyp)
      }
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      break
    }
    case 'VendingMachine': {
      ctx.beginPath()
      ctx.rect(x - r * 0.75, y - r, r * 1.5, r * 2)
      ctx.fill()
      ctx.lineWidth = px(1.2)
      ctx.stroke()
      break
    }
    default: {
      ctx.beginPath()
      ctx.arc(x, y, r * 0.7, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }
  ctx.restore()
}

function cross(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number
) {
  ctx.beginPath()
  ctx.moveTo(x - s, y - s)
  ctx.lineTo(x + s, y + s)
  ctx.moveTo(x + s, y - s)
  ctx.lineTo(x - s, y + s)
  ctx.stroke()
}

function hexA(hex: string, alpha: number) {
  const h = hex.replace('#', '')
  const n = parseInt(
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h,
    16
  )
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}
