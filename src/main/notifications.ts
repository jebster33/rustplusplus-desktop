import { BrowserWindow, Notification } from 'electron'
import type { GameEvent, Settings } from '@shared/types'

export interface Dispatcher {
  /** relays a line to in-game team chat */
  teamChat(message: string): Promise<void>
  /** brings the app forward when a toast is clicked */
  focus(): void
}

/**
 * Applies the per-event-kind alert rules: desktop toast, in-app toast, sound
 * and optional relay back into in-game team chat.
 */
export class Notifier {
  private settings: Settings
  private dispatcher: Dispatcher
  private window: BrowserWindow | null = null
  /** collapse duplicate events fired within this window */
  private recent = new Map<string, number>()

  constructor(settings: Settings, dispatcher: Dispatcher) {
    this.settings = settings
    this.dispatcher = dispatcher
  }

  setWindow(win: BrowserWindow | null) {
    this.window = win
  }

  updateSettings(settings: Settings) {
    this.settings = settings
  }

  dispatch(event: GameEvent, opts: { force?: boolean } = {}) {
    const rule = this.settings.alerts[event.kind]
    if (!rule) return
    if (!opts.force && !rule.enabled) return

    const key = `${event.kind}:${event.title}:${event.body}`
    const now = Date.now()
    const last = this.recent.get(key)
    if (!opts.force && last && now - last < 4_000) return
    this.recent.set(key, now)
    if (this.recent.size > 200) {
      for (const [k, t] of this.recent) {
        if (now - t > 60_000) this.recent.delete(k)
      }
    }

    if (rule.desktop && Notification.isSupported()) {
      const toast = new Notification({
        title: event.title,
        body: event.body,
        silent: true,
        urgency: 'normal'
      })
      toast.on('click', () => {
        this.dispatcher.focus()
        this.window?.webContents.send('app:focusEvent', event.id)
      })
      toast.show()
    }

    if (rule.inApp || rule.sound) {
      this.window?.webContents.send('app:toast', {
        event,
        show: rule.inApp,
        sound: rule.sound && !this.settings.masterMute,
        volume: this.settings.soundVolume,
        durationMs: this.settings.toastDurationMs
      })
    }

    if (rule.teamChat) {
      const line = `[Rust++] ${event.title}${
        event.location ? ` @ ${event.location}` : ''
      }`
      this.dispatcher.teamChat(line).catch(() => {
        /* not connected — nothing to relay to */
      })
    }
  }
}
