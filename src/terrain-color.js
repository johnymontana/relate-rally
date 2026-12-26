import * as T from 'three'
import { registered } from './geo/registration.js'

// Pooled only for the current scene. Never mutate a shared decoded photo.
export function textureCost(width, height) {
  let bytes = 0
  for (;;) {
    bytes += width * height * 4
    if (width <= 1 && height <= 1) return bytes
    width = Math.max(1, width >> 1)
    height = Math.max(1, height >> 1)
  }
}

// The browser only supplies a coarse hint on some devices. This limits
// optional tint textures. It never deletes the saved source or changes grip.
export function imageBudget(reduced, memory = globalThis.navigator?.deviceMemory) {
  const MiB = 1024 * 1024
  if (memory > 0 && memory <= 1) return { limit: 0, bytes: 0, detail: false }
  if (memory > 0 && memory <= 2) return { limit: 768, bytes: 4 * MiB, detail: false }
  return reduced
    ? { limit: 1536, bytes: 24 * MiB, detail: true }
    : { limit: 3072, bytes: 64 * MiB, detail: true }
}

export function textureSize(canvas, { limit, bytes }) {
  if (!canvas || !limit || !(canvas.width > 0 && canvas.height > 0)) return
  const ratio = Math.min(1, limit / Math.max(canvas.width, canvas.height))
  const width = Math.max(1, Math.round(canvas.width * ratio))
  const height = Math.max(1, Math.round(canvas.height * ratio))
  if (!Number.isFinite(width + height)) return
  const cost = textureCost(width, height)
  if (cost <= bytes) return { width, height, cost }
}

function upload(canvas, { width, height }) {
  let target = canvas
  if (canvas.width !== width || canvas.height !== height) {
    target = document.createElement('canvas')
    target.width = width
    target.height = height
    try {
      const ctx = target.getContext('2d')
      if (!ctx) throw Error('Image buffer unavailable')
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(canvas, 0, 0, width, height)
    } catch {
      target.width = target.height = 1
      return null
    }
  }
  const texture = new T.CanvasTexture(target)
  texture.colorSpace = T.SRGBColorSpace
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  if (target !== canvas)
    texture.addEventListener('dispose', () => {
      target.width = target.height = 1
    })
  return texture
}

// Coordinates address pixel edges. The first pixel centre lies half a
// texel inside. Three flips canvas rows at upload, so V increases north.
export function uvFrame(geo, [w, s, e, n]) {
  return new T.Vector4(
    (geo.lon - w) / (e - w),
    (geo.lat - s) / (n - s),
    1 / (geo.sx * (e - w)),
    -1 / (geo.sz * (n - s)),
  )
}

export function coverage(land, x, z, d, width, cell) {
  if (d - width < 4) return 0
  if (land.mask.hit({ x, z }, 2 + cell * 0.8, undefined, null)) return 0
  return Math.min(1, (d - width - 4) / 9)
}

export function terrainColor(material, course, geo, painted, reduced, budget = imageBudget(reduced)) {
  const base = course.imagery
  if (!base?.canvas || base.cloudy || base.missing) return
  const size = textureSize(base.canvas, budget)
  if (!size) return
  const sat = upload(base.canvas, size)
  if (!sat) return
  const fine =
    budget.detail &&
    registered(course.aerial) &&
    textureSize(course.aerial.canvas, {
      limit: budget.limit,
      bytes: budget.bytes - size.cost,
    })
  const detail = fine ? upload(course.aerial.canvas, fine) : null
  const textures = detail ? [sat, detail] : [sat]
  material.userData.aerialBytes = textures.reduce((n, t) => n + textureCost(t.image.width, t.image.height), 0)
  material.addEventListener('dispose', () => {
    for (const t of textures) t.dispose()
  })
  material.customProgramCacheKey = () => 'terrain-v2-' + !!detail + '-' + painted
  material.onBeforeCompile = (shader) => {
    shader.uniforms.ortho = { value: sat }
    shader.uniforms.geo = { value: uvFrame(geo, base.bounds) }
    if (detail) {
      shader.uniforms.tiles = { value: detail }
      shader.uniforms.tileGeo = { value: uvFrame(geo, course.aerial.bounds) }
      shader.fragmentShader =
        '#define ROAD_DETAIL 1\nuniform vec4 tileGeo; uniform sampler2D tiles;\n' + shader.fragmentShader
    }
    shader.vertexShader =
      'attribute vec2 terrainMask; varying vec2 geoPos; varying vec3 landMix;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        geoPos=position.xz;
        landMix=vec3(terrainMask,normal.y);
      `,
      )
    shader.fragmentShader =
      'varying vec2 geoPos; varying vec3 landMix; uniform vec4 geo; uniform sampler2D ortho;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        float distanceM=length(vViewPosition);
        vec2 coord=geo.xy+geo.zw*geoPos;
        vec2 margin=min(coord,1.-coord);
        float validBase=smoothstep(0.,.012,min(margin.x,margin.y));
        vec4 photo=texture2D(ortho,coord,1.5);
        vec3 aerial=photo.rgb;
        #ifdef ROAD_DETAIL
          vec2 localUV=tileGeo.xy+tileGeo.zw*geoPos;
          vec2 edge=min(localUV,1.-localUV);
          vec4 fine=texture2D(tiles,localUV,2.);
          float weight=smoothstep(0.,.025,min(edge.x,edge.y))*smoothstep(.65,1.,fine.a);
          aerial=mix(aerial,fine.rgb,.72*weight);
        #endif
        // Use local chroma with a narrow brightness range. Suppress dark
        // cast shadows and bright objects before applying scene lighting.
        float lum=dot(aerial,vec3(.2126,.7152,.0722));
        float exposure=smoothstep(.009,.05,lum)*(1.-smoothstep(.43,.75,lum));
        vec3 tint=clamp(aerial/max(lum,.025),vec3(.58),vec3(1.55));
        float rock=1.-smoothstep(.5,.93,landMix.z);
        vec3 groundTint=mix(vec3(.96,1.03,.91),vec3(1.09,1.,.94),landMix.y);
        groundTint=mix(groundTint,vec3(1.13,1.04,1.03),rock);
        vec3 local=diffuseColor.rgb*groundTint;
        vec3 target=local*mix(tint,vec3(1.),.26+rock*.4)*clamp(.82+lum*1.1,.85,1.24);
        float blendM=.27+.52*smoothstep(16.,160.,distanceM);
        diffuseColor.rgb=mix(local,target,validBase*photo.a*landMix.x*blendM*exposure);
      `,
      )
  }
}

// Keep skirts for subpixel gaps, but never light a top edge as a vertical wall.
// Match both endpoints of each coarse segment including the texture coordinate.
// Edge normals depend only on world position, independent of mesh resolution.
export function stitch(geom, res, neighbour, ground) {
  const { position, normal, uv } = geom.attributes
  const stride = res + 3
  const n = new T.Vector3()
  function side(start, step, out, other) {
    const interval = other && other < res ? res / other : 1
    for (let i = 0; i <= res; i++) {
      const k = start + i * step
      const x = position.getX(k),
        z = position.getZ(k)
      if (i % interval === 0) {
        n.set(ground(x - 3, z).y - ground(x + 3, z).y, 6, ground(x, z - 3).y - ground(x, z + 3).y).normalize()
        normal.setXYZ(k, n.x, n.y, n.z)
      }
    }
    for (let i = 0; i <= res; i++) {
      const k = start + i * step
      if (i % interval) {
        const a = k - (i % interval) * step,
          b = a + interval * step
        const t = (i % interval) / interval
        const lerp = (p, q) => p + (q - p) * t
        position.setY(k, lerp(position.getY(a), position.getY(b)))
        uv.setY(k, lerp(uv.getY(a), uv.getY(b)))
        n.fromBufferAttribute(normal, a).lerp(edge.fromBufferAttribute(normal, b), t).normalize()
        normal.setXYZ(k, n.x, n.y, n.z)
      }
      position.setY(k + out, position.getY(k) - 9)
      normal.copyAt(k + out, normal, k)
      uv.copyAt(k + out, uv, k)
    }
  }
  const edge = new T.Vector3()
  const first = stride + 1
  side(first, 1, -stride, neighbour(0, -1))
  side(first + res * stride, 1, stride, neighbour(0, 1))
  side(first, stride, -1, neighbour(-1, 0))
  side(first + res, stride, 1, neighbour(1, 0))
}
