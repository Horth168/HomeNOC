import sharp from 'sharp'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const pub = join(import.meta.dirname, '..', 'public'), svg = readFileSync(join(pub, 'favicon.svg'), 'utf8')
const square = svg.replace(' rx="15"', '')
const padded = square.replace('<path d="M12', '<g transform="translate(9.6 9.6) scale(.7)"><path d="M12').replace('</svg>', '</g></svg>')
const out = (s, size, name) => sharp(Buffer.from(s), { density: 600 }).resize(size, size).png().toFile(join(pub, name))
await Promise.all([out(svg, 192, 'icon-192.png'), out(svg, 512, 'icon-512.png'), out(padded, 512, 'icon-maskable-512.png'), out(square, 180, 'apple-touch-icon.png')])

// iOS shows one of these while the installed app starts. The size must match the phone exactly.
const phones = [[375, 667, 2], [414, 896, 2], [375, 812, 3], [390, 844, 3], [393, 852, 3], [402, 874, 3], [414, 896, 3], [420, 912, 3], [428, 926, 3], [430, 932, 3], [440, 956, 3]]
mkdirSync(join(pub, 'splash'), { recursive: true })
const links = await Promise.all(phones.map(async ([w, h, r]) => {
  const W = w * r, H = h * r, S = 104 * r, logo = await sharp(Buffer.from(svg), { density: 600 }).resize(S, S).png().toBuffer(), f = `splash/${W}x${H}.png`
  await sharp({ create: { width: W, height: H, channels: 3, background: '#050910' } }).composite([{ input: logo, left: Math.round((W - S) / 2), top: Math.round((H - S) / 2) }]).png({ palette: true }).toFile(join(pub, f))
  return `    <link rel="apple-touch-startup-image" href="/${f}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)" />`
}))
const page = join(pub, '..', 'index.html'), html = readFileSync(page, 'utf8').replace(/ *<link rel="apple-touch-startup-image".*\n/g, '')
writeFileSync(page, html.replace('    <script src="/theme.js">', `${links.join('\n')}\n    <script src="/theme.js">`))
