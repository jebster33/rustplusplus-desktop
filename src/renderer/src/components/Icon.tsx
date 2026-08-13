import React from 'react'

export type IconName =
  | 'dashboard'
  | 'map'
  | 'alarm'
  | 'team'
  | 'bell'
  | 'feed'
  | 'server'
  | 'settings'
  | 'shop'
  | 'cargo'
  | 'heli'
  | 'ch47'
  | 'crate'
  | 'oilrig'
  | 'explosion'
  | 'skull'
  | 'login'
  | 'logout'
  | 'crown'
  | 'chat'
  | 'plug'
  | 'tc'
  | 'wipe'
  | 'check'
  | 'x'
  | 'plus'
  | 'minus'
  | 'refresh'
  | 'trash'
  | 'minimize'
  | 'maximize'
  | 'close'
  | 'search'
  | 'clock'
  | 'sun'
  | 'moon'
  | 'link'
  | 'switch'
  | 'box'
  | 'target'
  | 'volume'
  | 'monitor'
  | 'steam'

const P: Record<IconName, React.ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </>
  ),
  map: (
    <>
      <path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4Z" />
      <path d="M9 4v13M15 6.5v13" />
    </>
  ),
  alarm: (
    <>
      <path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6Z" />
      <path d="M10 19a2 2 0 0 0 4 0" />
    </>
  ),
  team: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 20a6 6 0 0 1 12 0" />
      <path d="M16 5.5a3 3 0 0 1 0 5.6M17.5 20a5.6 5.6 0 0 0-2-4.2" />
    </>
  ),
  bell: (
    <>
      <path d="M18 15V10a6 6 0 1 0-12 0v5l-1.6 2.4h15.2L18 15Z" />
      <path d="M10 19.5a2 2 0 0 0 4 0" />
    </>
  ),
  feed: (
    <>
      <path d="M4 5h16M4 10h16M4 15h11M4 20h7" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z" />
    </>
  ),
  shop: (
    <>
      <path d="M4 8h16l-1 4H5L4 8Z" />
      <path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />
      <path d="M7 8V5h10v3" />
    </>
  ),
  cargo: (
    <>
      <path d="M3 16h18l-2 4H5l-2-4Z" />
      <path d="M6 16V9h9l3 3v4" />
      <path d="M9 9V6h4v3" />
    </>
  ),
  heli: (
    <>
      <path d="M3 6h18" />
      <path d="M12 6v3" />
      <path d="M6 12a3 3 0 0 1 3-3h5l4 4v2H9a3 3 0 0 1-3-3Z" />
      <path d="M18 15l3 3M8 15v3" />
    </>
  ),
  ch47: (
    <>
      <path d="M2 6h8M14 6h8" />
      <path d="M6 6v3M18 6v3" />
      <path d="M4 13a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2Z" />
      <path d="M8 17v2M16 17v2" />
    </>
  ),
  crate: (
    <>
      <rect x="3.5" y="6.5" width="17" height="12" rx="1.5" />
      <path d="M3.5 10.5h17M9 6.5v12M15 6.5v12" />
    </>
  ),
  oilrig: (
    <>
      <path d="M4 20h16" />
      <path d="M7 20V9l5-5 5 5v11" />
      <path d="M7 13h10M9.5 20v-4h5v4" />
    </>
  ),
  explosion: (
    <>
      <path d="M12 2.5 14 8l5-2-2.5 5 5 1.5-5 1.5L19 19l-5-2-2 5.5L10 17l-5 2 2.5-5L2.5 12.5l5-1.5L5 6l5 2 2-5.5Z" />
    </>
  ),
  skull: (
    <>
      <path d="M12 3a8 8 0 0 0-8 8c0 2.6 1.3 4.3 3 5.4V19a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-2.6c1.7-1.1 3-2.8 3-5.4a8 8 0 0 0-8-8Z" />
      <circle cx="9" cy="11" r="1.5" />
      <circle cx="15" cy="11" r="1.5" />
    </>
  ),
  login: (
    <>
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <path d="M10 17l5-5-5-5M15 12H3" />
    </>
  ),
  logout: (
    <>
      <path d="M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4" />
      <path d="M16 17l5-5-5-5M21 12H9" />
    </>
  ),
  crown: (
    <>
      <path d="M3 7l4 4 5-6 5 6 4-4v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Z" />
    </>
  ),
  chat: (
    <>
      <path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5Z" />
    </>
  ),
  plug: (
    <>
      <path d="M9 3v6M15 3v6" />
      <path d="M6 9h12v3a6 6 0 0 1-12 0V9Z" />
      <path d="M12 18v3" />
    </>
  ),
  tc: (
    <>
      <path d="M4 8l8-4 8 4v8l-8 4-8-4V8Z" />
      <path d="M12 12v8M4 8l8 4 8-4" />
    </>
  ),
  wipe: (
    <>
      <path d="M20 12a8 8 0 1 1-3-6.2" />
      <path d="M21 4v5h-5" />
    </>
  ),
  check: <path d="M4 12.5 9 17.5 20 6.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0-2 6.3" />
      <path d="M21 4v5h-5" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M10 11v6M14 11v6" />
      <path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3" />
    </>
  ),
  minimize: <path d="M5 12h14" />,
  maximize: <rect x="5" y="5" width="14" height="14" rx="1.5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.5l3.5 2" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />,
  link: (
    <>
      <path d="M10 13a4 4 0 0 0 5.7.3l3-3A4 4 0 0 0 13 4.6l-1.7 1.7" />
      <path d="M14 11a4 4 0 0 0-5.7-.3l-3 3A4 4 0 0 0 11 19.4l1.7-1.7" />
    </>
  ),
  switch: (
    <>
      <rect x="2.5" y="7" width="19" height="10" rx="5" />
      <circle cx="16.5" cy="12" r="3" />
    </>
  ),
  box: (
    <>
      <path d="M21 8l-9-5-9 5 9 5 9-5Z" />
      <path d="M3 8v8l9 5 9-5V8M12 13v8" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v3M12 20v3M1 12h3M20 12h3" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9v6h4l5 4V5L8 9H4Z" />
      <path d="M17 9.5a3.5 3.5 0 0 1 0 5M19.5 7a7 7 0 0 1 0 10" />
    </>
  ),
  monitor: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  ),
  steam: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="15" cy="9.5" r="2.5" />
      <path d="M3.6 15.5l5.4 2.2a2.6 2.6 0 1 0 1.5-3.6L9 13.6" />
    </>
  )
}

export function Icon({
  name,
  size = 18,
  className,
  style,
  fill = false
}: {
  name: IconName
  size?: number
  className?: string
  style?: React.CSSProperties
  fill?: boolean
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden
    >
      {P[name] ?? P.dashboard}
    </svg>
  )
}

/** Maps catalog icon slugs to the icon set. */
export function eventIcon(slug: string): IconName {
  const map: Record<string, IconName> = {
    cargo: 'cargo',
    heli: 'heli',
    ch47: 'ch47',
    crate: 'crate',
    oilrig: 'oilrig',
    explosion: 'explosion',
    skull: 'skull',
    login: 'login',
    logout: 'logout',
    crown: 'crown',
    chat: 'chat',
    alarm: 'alarm',
    plug: 'plug',
    tc: 'tc',
    shop: 'shop',
    server: 'server',
    wipe: 'wipe',
    team: 'team'
  }
  return map[slug] ?? 'bell'
}
