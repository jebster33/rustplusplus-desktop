import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type {
  AppState,
  GameEvent,
  PairingProgress,
  Settings
} from '@shared/types'
import { defaultAlertRules } from '@shared/catalog'
import type { PreloadApi } from '../../preload'

declare global {
  interface Window {
    api: PreloadApi
  }
}

export const api = window.api

const emptyState: AppState = {
  ready: false,
  hasCredentials: false,
  steamId: null,
  fcmListening: false,
  servers: [],
  activeServerId: null,
  connection: 'disconnected',
  connectionError: null,
  info: null,
  time: null,
  team: null,
  markers: [],
  map: null,
  devices: [],
  events: [],
  chat: [],
  settings: {
    activeServerId: null,
    pollMapMarkers: 10000,
    pollTeam: 5000,
    pollInfo: 30000,
    minimizeToTray: true,
    launchOnStartup: false,
    startMinimized: false,
    masterMute: false,
    soundVolume: 0.6,
    toastDurationMs: 8000,
    deathMarkerDurationMs: 120000,
    afkThresholdSeconds: 300,
    mapShowMonuments: true,
    mapShowGrid: true,
    mapShowTeam: true,
    mapShowEvents: true,
    mapShowVending: false,
    mapShowDeaths: true,
    mapShowRadius: true,
    mapFollowSelf: false,
    overlayEnabled: false,
    overlayOpacity: 0.85,
    overlayZoom: 2,
    overlayClickThrough: true,
    overlayAlwaysOnTop: true,
    accent: '#cd412b',
    cargoEgressMinutes: 50,
    crateUnlockMinutes: 120,
    shopWatchlist: [],
    alerts: defaultAlertRules()
  } as Settings,
  timers: [],
  deaths: []
}

export interface Toast {
  id: string
  event: GameEvent
  expiresAt: number
}

interface Ctx {
  state: AppState
  toasts: Toast[]
  dismissToast: (id: string) => void
  pairing: PairingProgress
  /** monotonically increasing clock used for countdowns */
  now: number
}

const StateContext = createContext<Ctx>({
  state: emptyState,
  toasts: [],
  dismissToast: () => {},
  pairing: { step: 'idle', message: '' },
  now: Date.now()
})

/** Short synthesised alert tones — avoids shipping audio assets. */
function playTone(kind: string, volume: number) {
  try {
    const AudioCtor =
      window.AudioContext ?? (window as any).webkitAudioContext
    if (!AudioCtor) return
    const ctx = new AudioCtor()
    const profile = kind.startsWith('team.death') || kind === 'player.death'
      ? [880, 620, 440]
      : kind.startsWith('alarm')
        ? [1046, 1046, 1046]
        : kind.startsWith('oilrig') || kind.startsWith('heli')
          ? [660, 880]
          : [520, 700]

    profile.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.value = freq
      const start = ctx.currentTime + i * 0.13
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(
        Math.max(0.001, volume * 0.35),
        start + 0.02
      )
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12)
      osc.connect(gain).connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.14)
    })
    setTimeout(() => ctx.close().catch(() => {}), 900)
  } catch {
    /* audio is best-effort */
  }
}

export function StateProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppState>(emptyState)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [pairing, setPairing] = useState<PairingProgress>({
    step: 'idle',
    message: ''
  })
  const [now, setNow] = useState(Date.now())
  const toastSeq = useRef(0)

  useEffect(() => {
    api.getState().then(setState)
    const offState = api.onState((patch) =>
      setState((prev) => ({ ...prev, ...patch }))
    )
    const offPairing = api.onPairing(setPairing)
    const offToast = api.onToast((payload: any) => {
      if (payload.sound) playTone(payload.event.kind, payload.volume ?? 0.6)
      if (!payload.show) return
      const id = `t${toastSeq.current++}`
      setToasts((prev) => [
        ...prev.slice(-4),
        {
          id,
          event: payload.event,
          expiresAt: Date.now() + (payload.durationMs ?? 8000)
        }
      ])
    })
    return () => {
      offState()
      offPairing()
      offToast()
    }
  }, [])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (!toasts.length) return
    setToasts((prev) => prev.filter((t) => t.expiresAt > now))
  }, [now, toasts.length])

  useEffect(() => {
    document.documentElement.style.setProperty(
      '--accent',
      state.settings.accent
    )
  }, [state.settings.accent])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const value = useMemo(
    () => ({ state, toasts, dismissToast, pairing, now }),
    [state, toasts, dismissToast, pairing, now]
  )

  return (
    <StateContext.Provider value={value}>{children}</StateContext.Provider>
  )
}

export function useApp() {
  return useContext(StateContext)
}

export function useAppState() {
  return useContext(StateContext).state
}

export function useSettings() {
  return useContext(StateContext).state.settings
}
