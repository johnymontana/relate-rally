async function loadCity() {
  const response = await fetch('/malmo/city.json.gz')
  if (!response.ok) throw Error('Malmö street data unavailable.')
  const blob = await response.blob()
  const bytes = new Uint8Array(await blob.slice(0, 2).arrayBuffer())
  return bytes[0] === 31 && bytes[1] === 139
    ? new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).json()
    : JSON.parse(await blob.text())
}

// Rasterise once per visit. The stage diagram and rotating HUD both use
// one pixel per metre in the same east/south frame as the street meshes.
export async function harbourMap() {
  const data = await loadCity()
  const left = -1728,
    top = -812
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#154660'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.translate(-left, -top)
  function fill(rings, color) {
    ctx.beginPath()
    for (const ring of rings) {
      ctx.moveTo(...ring[0])
      for (const point of ring) ctx.lineTo(...point)
      ctx.closePath()
    }
    ctx.fillStyle = color
    ctx.fill('evenodd')
  }
  for (const feature of data.ground) fill(feature, '#66747d')
  for (const feature of data.walks) fill(feature, '#1f2834')
  for (const feature of data.grass) fill(feature, '#2c5047')
  for (const b of data.buildings) fill([b.ring, ...b.holes], b.model ? '#ecb86b' : '#3d4957')
  return { ...data, canvas, left, top }
}
