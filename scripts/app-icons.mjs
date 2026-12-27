// Run `node scripts/app-icons.mjs` with Inkscape after changing the 62 × 38 mark.
// The PNGs are checked in so the web and portable builds need no graphics tools.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'

const svg = readFileSync('public/mark.svg', 'utf8')
const { background_color } = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
mkdirSync('public/icons', { recursive: true })

function icon(name, size, box = 78) {
  const viewBox = [31 - box / 2, 19 - box / 2, box, box].join(' ')
  execFileSync('inkscape', [
    '--pipe', '--export-area-page', '--export-background-opacity=1',
    '--export-background=' + background_color, '--export-width=' + size,
    '--export-filename=public/icons/' + name + '.png',
  ], { input: svg.replace('viewBox="0 0 62 38"', 'viewBox="' + viewBox + '"') })
}

icon('apple-touch-icon', 180)
icon('rally-192', 192)
icon('rally-512', 512)
// The entire mark fits in the maskable safe circle of radius 40% of the side.
icon('rally-maskable-512', 512, 92)
