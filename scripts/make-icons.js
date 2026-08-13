/**
 * Generates the app + tray icons (PNG and ICO) with no image dependencies.
 * Run with `npm run icons`. Output goes to resources/.
 */
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

/* ---------------- PNG encoding ---------------- */

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()

function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0 // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/* ---------------- drawing ---------------- */

const BG = [0x18, 0x14, 0x12]
const ACCENT = [0xcd, 0x41, 0x2b]
const ACCENT_LIGHT = [0xe4, 0x5c, 0x3c]

/** Signed distance to a rounded rectangle, used for antialiased edges. */
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r)
  const qy = Math.abs(py - cy) - (hh - r)
  const ox = Math.max(qx, 0)
  const oy = Math.max(qy, 0)
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r
}

function draw(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const s = size / 256 // design is authored at 256px

  // plus-sign geometry: two "+" marks side by side => "++"
  const barLen = 62 * s
  const barThick = 20 * s
  const round = 5 * s
  const plusY = 128 * s
  const centres = [
    { x: 92 * s, colour: ACCENT_LIGHT },
    { x: 168 * s, colour: ACCENT }
  ]

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const i = (y * size + x) * 4

      // background plate
      const bgD = sdRoundRect(px, py, size / 2, size / 2, size / 2, size / 2, 56 * s)
      const bgA = clamp01(0.5 - bgD)
      let r = BG[0]
      let g = BG[1]
      let b = BG[2]
      let a = bgA

      // subtle warm glow from the top-left, matching the app's background
      const glow = clamp01(1 - Math.hypot(px - 60 * s, py - 40 * s) / (170 * s))
      r += glow * 26
      g += glow * 10
      b += glow * 6

      for (const c of centres) {
        const h = sdRoundRect(px, py, c.x, plusY, barLen / 2, barThick / 2, round)
        const v = sdRoundRect(px, py, c.x, plusY, barThick / 2, barLen / 2, round)
        const d = Math.min(h, v)
        const cover = clamp01(0.5 - d) * a
        if (cover > 0) {
          r = r * (1 - cover) + c.colour[0] * cover
          g = g * (1 - cover) + c.colour[1] * cover
          b = b * (1 - cover) + c.colour[2] * cover
        }
      }

      rgba[i] = Math.round(clamp(r, 0, 255))
      rgba[i + 1] = Math.round(clamp(g, 0, 255))
      rgba[i + 2] = Math.round(clamp(b, 0, 255))
      rgba[i + 3] = Math.round(a * 255)
    }
  }
  return rgba
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const clamp01 = (v) => clamp(v, 0, 1)

/* ---------------- ICO ---------------- */

function encodeIco(pngs) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(pngs.length, 4)

  const entries = []
  let offset = 6 + pngs.length * 16
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e[2] = 0 // palette
    e[3] = 0
    e.writeUInt16LE(1, 4) // colour planes
    e.writeUInt16LE(32, 6) // bits per pixel
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    entries.push(e)
    offset += data.length
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
}

/* ---------------- output ---------------- */

const out = path.join(__dirname, '..', 'resources')
fs.mkdirSync(out, { recursive: true })

const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngs = sizes.map((size) => ({
  size,
  data: encodePng(size, size, draw(size))
}))

fs.writeFileSync(path.join(out, 'icon.png'), pngs.at(-1).data)
fs.writeFileSync(
  path.join(out, 'tray.png'),
  pngs.find((p) => p.size === 32).data
)
fs.writeFileSync(
  path.join(out, 'tray@2x.png'),
  pngs.find((p) => p.size === 64).data
)
fs.writeFileSync(path.join(out, 'icon.ico'), encodeIco(pngs))

console.log(
  'wrote resources/icon.png, icon.ico, tray.png, tray@2x.png',
  sizes.join('/')
)
