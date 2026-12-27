import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'))

function checkIcon(src, size) {
  assert.match(src, /^\/icons\/[a-z0-9-]+\.png$/)
  const png = readFileSync(new URL('../public' + src, import.meta.url))
  assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.equal(png.readUInt32BE(16), size)
  assert.equal(png.readUInt32BE(20), size)
}

test('Relate Rally installs at the site root for both screen orientations', () => {
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/)
  assert.equal(manifest.name, 'Relate Rally')
  assert.equal(manifest.short_name, 'Relate Rally')
  for (const field of ['id', 'scope', 'start_url']) assert.equal(manifest[field], '/')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.orientation, 'any')
  assert.ok(html.includes(`name="theme-color" content="${manifest.theme_color}"`))
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/)
})

test('home screen icons match the declared sizes for Android and iOS', () => {
  for (const [purpose, size] of [['any', 192], ['any', 512], ['maskable', 512]]) {
    const icon = manifest.icons.find((item) => item.purpose === purpose && item.sizes === `${size}x${size}`)
    assert.equal(icon?.type, 'image/png')
    checkIcon(icon.src, size)
  }
  const apple = html.match(/rel="apple-touch-icon" sizes="180x180" href="([^"]+)"/)
  checkIcon(apple?.[1], 180)
})
