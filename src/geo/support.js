// Corroboration for the reviewed width only. A gap is not a correction.
export function widthSupport(course, pack) {
  const data = pack.support
  if (
    !data ||
    !course.pack ||
    !course.roadDate ||
    data.roadDate !== course.roadDate ||
    data.accessed !== pack.sourceDate ||
    data.width !== pack.width
  )
    return
  const spans = data.spans.filter((r) =>
    course.linear?.visits.some(
      (v) => v.way === r.way && Math.min(v.from, v.to) < r.end && Math.max(v.from, v.to) > r.start,
    ),
  )
  if (spans.length) return { ...data, spans }
}

export function surveyLinks(visits, support) {
  if (!support) return []
  const rows = []
  for (const s of visits) {
    if (s.width !== support.width || s.widthEvidence) continue
    for (const r of support.spans) {
      if (s.way !== r.way) continue
      const low = Math.max(Math.min(s.sourceStart, s.sourceEnd), r.start)
      const high = Math.min(Math.max(s.sourceStart, s.sourceEnd), r.end)
      if (low < high)
        rows.push({
          seq: s.seq,
          way: s.way,
          low,
          high,
          id: r.id,
          width: s.width,
          residual: r.residual,
          survey: support.survey,
        })
    }
  }
  return rows
}

export function supportText(links, seq, fraction) {
  const row = links?.find(
    (r) => r.seq === seq && fraction >= r.low && (fraction < r.high || (fraction === 1 && r.high === 1)),
  )
  if (!row) return ''
  const percent = (t) => (t * 100).toFixed(1) + '%'
  return (
    ' · IGN ' +
    row.id +
    ' · matched ' +
    percent(row.low) +
    '–' +
    percent(row.high) +
    ' of way · largest sampled offset ' +
    row.residual.toFixed(1) +
    ' m'
  )
}
