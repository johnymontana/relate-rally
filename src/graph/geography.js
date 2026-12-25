// Keep NEXT exclusively for the racing line. Build this optional layer once,
// then hand off plain rows to the preview, vehicle and renderer.
export function stageGeography(query, pilot, length) {
  if (pilot?.version !== 1 || !pilot.sections?.length) return null
  const rows = pilot.sections.map((section, seq) => ({
    ...section,
    seq,
    start: section.start * length,
    end: section.end * length,
  }))
  query(
    `MATCH (s:Stage)
    UNWIND $rows AS r
    CREATE (s)-[:CONTAINS]->(p:RoadSection) SET p = r
    WITH p ORDER BY p.seq
    WITH collect(p) AS chain
    UNWIND range(1, size(chain)-1) AS i
    WITH chain[i-1] AS a, chain[i] AS b
    CREATE (a)-[:NEXT_SECTION]->(b)`,
    { rows },
  )
  query(`CREATE (f:Forest {source:'IGN MNH'})
    WITH f MATCH (p:RoadSection) WHERE p.cover = 'forest'
    CREATE (p)-[:SURROUNDED_BY]->(f)`)
  for (const b of pilot.buildings ?? []) {
    query(
      `CREATE (b:Building {key:$id, height:$height})
      WITH b UNWIND $near AS n
      MATCH (r:RoadSection) WHERE r.seq = n.seq
      CREATE (r)-[:PASSES_NEAR {distanceM:n.distanceM}]->(b)`,
      {
        id: b.id, height: b.height,
        near: b.near.map((seq, i) => ({ seq, distanceM: b.distances?.[i] ?? null })),
      },
    )
    if (b.place) {
      const { id, name, category } = b.place
      query(
        `MATCH (b:Building {key:$building})
        CREATE (b)-[:CONTAINS]->(:Place {key:$id,name:$name,category:$category})`,
        { building: b.id, id, name, category },
      )
    }
  }
  const sections = query(`MATCH (:Stage)-[:CONTAINS]->(r:RoadSection)
    RETURN r.seq AS seq, r.start AS start, r.end AS end, r.width AS width,
           r.cover AS cover, r.way AS way ORDER BY seq`)
  const landmarks = query(`MATCH (r:RoadSection)-[link:PASSES_NEAR]->(b:Building)-[:CONTAINS]->(p:Place)
    RETURN b.key AS id, p.name AS name, p.category AS category,
      min(r.start) AS start, max(r.end) AS end, min(link.distanceM) AS distanceM ORDER BY start`)
  return { ...pilot, sections, landmarks }
}
