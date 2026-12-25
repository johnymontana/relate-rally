// Allow a single, explicit distance. Lane counts, ranges and vague estimates
// are not width measurements. Bare OSM lengths use metres.
export function metres(value) {
  const match = /^([0-9]+(?:\.[0-9]+)?)\s*(m|ft)?$/i.exec(String(value ?? '').trim())
  if (!match) return null
  const m = Number(match[1]) * (match[2]?.toLowerCase() === 'ft' ? 0.3048 : 1)
  return Number.isFinite(m) && m >= 0 ? m : null
}

export function mappedWidth(tags) {
  const carriageway = tags['width:carriageway']
  // Generic width can include parking or shoulders.
  const ambiguous = Object.keys(tags).some((k) => /^(parking|shoulder)(:|$)/.test(k) && tags[k] !== 'no')
  const raw = carriageway ?? (ambiguous ? null : tags.width)
  const width = metres(raw)
  if (!width || width > 20) return {}
  const shoulder = metres(tags['shoulder:width'])
  return {
    carriageway: width,
    widthTag: carriageway != null ? 'width:carriageway' : 'width',
    rawWidth: String(raw),
    ...(shoulder != null && shoulder <= 4 && { shoulder }),
  }
}

// Keep the tyre envelope inside both edges when recovering at d=0.
export const minSide = 1.2
export class NarrowRoad extends Error {
  constructor() {
    super(
      'A mapped edge leaves less than 1.2 m from the driving line. Choose another area or widen the narrow sections for this course.',
    )
  }
}

export function applyProfiles(course, sections, sources, observations) {
  if (!course.linear) return
  const profiles = new Map()
  for (const c of course.roadProfiles ?? []) {
    const v = course.linear.visits[c.visit]
    if (
      !v ||
      v.sourceKey !== c.subject ||
      !Number.isFinite(c.width) ||
      !c.provider ||
      !c.release ||
      !c.method ||
      !c.confirmed ||
      c.ambiguous ||
      c.conflict
    )
      continue
    // A duplicate match needs review before either profile can be used.
    profiles.set(c.visit, profiles.has(c.visit) ? null : c)
  }
  const compiled = new Map()
  for (const s of sections) {
    const v = course.linear.visits[s.visit],
      c = profiles.get(s.visit)
    // A reviewed pilot width wins over a generic live road tag.
    if (!c && (s.width != null || v.carriageway == null)) continue
    if (!compiled.has(v.visit)) {
      const measured = c ? c.width : v.carriageway
      let left = c?.left ?? measured / 2,
        right = c?.right ?? measured / 2
      const bank = c?.bank,
        shoulder = c ? c.shoulder : v.shoulder
      if (
        !Number.isFinite(measured) ||
        measured <= 0 ||
        measured > 20 ||
        ![left, right].every((x) => Number.isFinite(x) && x > 0) ||
        Math.abs(left + right - measured) > 0.001 ||
        (bank != null && (!Number.isFinite(bank) || Math.abs(bank) > 0.15)) ||
        (shoulder != null && (!Number.isFinite(shoulder) || shoulder < 0 || shoulder > 4))
      )
        throw new Error('Invalid cross section at visit ' + s.visit)
      const assist = Math.min(left, right) < minSide
      if (assist && !course.geometryAssists?.minimumWidth) throw new NarrowRoad()
      if (assist) {
        left = Math.max(minSide, left)
        right = Math.max(minSide, right)
      }
      const id = 'width/' + v.visit
      const source = c ? id : 'roads'
      if (c) sources.push({ id, name: c.provider, release: c.release })
      const method = c?.method ?? 'OSM ' + v.widthTag + '=' + v.rawWidth
      const base = {
        source,
        visit: s.visit,
        subject: v.sourceKey,
        start: v.start,
        end: v.end,
        method,
        confidence: c ? 'confirmed' : 'mapped',
      }
      observations.push({ ...base, id, field: 'width', unit: 'm', raw: measured, value: measured })
      if (assist)
        observations.push({
          ...base,
          id: id + '/assist',
          source: 'game',
          field: 'width',
          unit: 'm',
          raw: measured,
          value: left + right,
          method: 'Assisted widening to 1.2 m minimum per side',
          confidence: 'assisted',
          dependsOn: [id],
        })
      if (bank != null)
        observations.push({ ...base, id: id + '/bank', field: 'bank', unit: 'ratio', value: bank })
      if (shoulder != null)
        observations.push({ ...base, id: id + '/shoulder', field: 'shoulder', unit: 'm', value: shoulder })
      compiled.set(v.visit, {
        width: assist ? left + right : measured,
        left,
        right,
        widthEvidence: assist ? id + '/assist' : id,
        ...(bank != null && { bank, bankEvidence: id + '/bank' }),
        ...(shoulder != null && { shoulder, shoulderEvidence: id + '/shoulder' }),
      })
    }
    Object.assign(s, compiled.get(s.visit))
  }
}

export function validateProfile(s) {
  if (s.left != null || s.right != null) {
    if (
      ![s.left, s.right].every((v) => Number.isFinite(v) && v >= minSide) ||
      Math.abs(s.left + s.right - s.width) > 0.001
    )
      throw new Error('Invalid geographic revision at section edges.')
  }
  if (s.bank != null && (!Number.isFinite(s.bank) || Math.abs(s.bank) > 0.15))
    throw new Error('Invalid geographic revision at section bank.')
  if (s.shoulder != null && (!Number.isFinite(s.shoulder) || s.shoulder < 0 || s.shoulder > 4))
    throw new Error('Invalid geographic revision at section shoulder.')
}
