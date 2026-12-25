import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'

const root = new URL('../', import.meta.url)
const vault = 'docs/adr/'
const notes = vault + 'ADR/'
const read = (path) => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n')
const prose = (path) => read(path).replace(/```[\s\S]*?```|`[^`\n]*`/g, '')
const files = readdirSync(new URL(notes, root)).filter((f) => f.endsWith('.md') && f !== 'index.md')
const ontology = parse(read(vault + 'ontology.yaml'))
const properties = ontology.nodes.decision.properties
const relationships = Object.values(ontology.relationships).map((r) => r.type)
const targetId = (link) => /^\[\[ADR\/(\d{4})\]\]$/.exec(link)?.[1]

function note(file) {
  assert.match(file, /^\d{4}\.md$/)
  const parts = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(read(notes + file))
  assert.ok(parts, file + ' needs YAML frontmatter')
  return { meta: parse(parts[1]), body: parts[2].trim() }
}

test('the vault identifies ADRs by string ID and connects decisions with typed edges', () => {
  assert.equal(ontology.nodes.decision.label, 'ADR')
  assert.deepEqual(properties.name, { type: 'STRING', key: true })
  assert.equal(properties.governs.type, 'LIST<STRING>')
  assert.equal(properties.body.type, 'STRING')
  assert.deepEqual(relationships.toSorted(), ['DEPENDS_ON', 'REFINES', 'SUPERSEDES'])
  for (const edge of Object.values(ontology.relationships)) {
    assert.equal(edge.from.node, 'decision')
    assert.equal(edge.to.node, 'decision')
  }
})

test('each numbered decision is indexed once with matching metadata, evidence and links', () => {
  const index = new Map()
  const row = /^\|\s*\[(\d{4})\]\(ADR\/(\d{4}\.md)\)\s*\|\s*([^|]+)\|\s*[^|\s]/gm
  for (const [, id, file, area] of prose(vault + 'README.md').matchAll(row)) {
    assert.equal(file, id + '.md', 'Index link for ' + id)
    assert.ok(!index.has(file), 'Duplicate index row for ' + file)
    index.set(file, area.trim().toLowerCase())
  }
  assert.ok(files.length, 'Missing ADRs')
  assert.deepEqual([...index.keys()].sort(), files.toSorted(), 'Check decision index against ADR filenames')

  for (const file of files) {
    const { meta, body } = note(file)
    assert.equal(meta.type, 'ADR', file)
    assert.equal(meta.name, file.slice(0, 4), file + ' needs a matching quoted name')
    assert.match(meta.title, /\S/, file)
    assert.match(meta.area, /\S/, file)
    assert.equal(meta.area.toLowerCase(), index.get(file), file + ' area differs from index')
    assert.equal(body.split('\n')[0], '# ADR ' + meta.name + ' — ' + meta.title, file)
    for (const heading of ['Context', 'Decision', 'Reason', 'Consequences', 'Evidence']) {
      assert.match(body, new RegExp('^## ' + heading + '\\s+[^#\\s]', 'm'), file + ' needs ' + heading)
    }

    assert.ok(['planned', 'implemented', 'historical'].includes(meta.availability), file + ' availability')
    assert.ok(['proposed', 'accepted', 'rejected', 'superseded'].includes(meta.status), file + ' status')
    if (meta.status === 'proposed') {
      assert.ok(!('decided' in meta || 'decided_by' in meta), file + ' proposal includes decision metadata')
    } else {
      assert.match(meta.decided, /^(\d{4}-\d{2}-\d{2}|not recorded)$/, file + ' decided')
      assert.ok(['maintainer', 'not recorded'].includes(meta.decided_by), file + ' decided_by')
    }

    assert.ok(Array.isArray(meta.governs) && meta.governs.length, file + ' needs governed paths')
    for (const path of meta.governs) {
      assert.match(path, /^(?!\/|\.\.?\/|\w+:)\S/, file)
      const target = new URL(path, root)
      assert.ok(target.href.startsWith(root.href) && existsSync(target), file + ' governs missing ' + path)
    }
    for (const [field, targets] of Object.entries(meta)) {
      if (field === 'type' || (field !== 'body' && Object.hasOwn(properties, field))) continue
      assert.ok(relationships.includes(field), file + ' unknown field ' + field)
      assert.ok(Array.isArray(targets) && targets.length, file + ' needs a list for ' + field)
      assert.equal(new Set(targets).size, targets.length, file + ' repeats a ' + field + ' link')
      for (const target of targets) {
        const id = targetId(target)
        assert.ok(id && id !== meta.name && index.has(id + '.md'), file + ' invalid link ' + target)
        assert.ok(body.includes('](' + id + '.md)'), file + ' needs a Markdown link for ' + target)
      }
    }
  }
})

test('Relate reads back the numbered notes, bodies, governed paths and typed relationships', (t) => {
  // Read all local fixture rows. The CLI's default display budget truncates
  // bodies at ADR 0027 and relationships at ADR 0032. Keep the subprocess memory bound independent.
  const options = {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, RELATE_MAX_OUTPUT_BYTES: '0', RELATE_MAX_ROWS: '0' },
  }
  const cli = spawnSync('relate', ['--version'], options)
  if (cli.error?.code === 'ENOENT') return t.skip('Install the Relate CLI to check graph retrieval')
  assert.ifError(cli.error)
  assert.equal(cli.status, 0, cli.stderr)
  function query(cypher) {
    const result = spawnSync(
      'relate',
      [
        'query',
        '--database',
        vault,
        '--snapshot-format',
        'markdown',
        '--read-only',
        '--mode',
        'jsonl',
        cypher,
      ],
      options,
    )
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  }

  const rows = query(`MATCH (a:ADR) RETURN a.name AS name, a.title AS title, a.status AS status,
    a.area AS area, a.availability AS availability, a.governs AS governs, a.body AS body ORDER BY name`)
  assert.deepEqual(
    rows.map((a) => a.name + '.md'),
    files.toSorted(),
  )
  const expected = []
  for (const { body, ...row } of rows) {
    const file = row.name + '.md'
    const source = note(file)
    assert.equal(body?.trim(), source.body, file + ' body')
    for (const key of Object.keys(row)) assert.deepEqual(row[key], source.meta[key], file + ' ' + key)
    for (const kind of relationships) {
      for (const target of source.meta[kind] ?? []) expected.push([row.name, kind, targetId(target)])
    }
  }
  const links = query('MATCH (a:ADR)-[r]->(b:ADR) RETURN a.name AS src, type(r) AS kind, b.name AS dest')
  assert.deepEqual(links.map(({ src, kind, dest }) => [src, kind, dest]).sort(), expected.sort())
})

test('local links resolve in project guides and ADRs', () => {
  const guides = [
    'AGENTS.md',
    'README.md',
    'art/README.md',
    'src/geo/README.md',
    'src/graph/README.md',
    vault + 'README.md',
  ]
  for (const file of [...guides, ...files.map((name) => notes + name)]) {
    for (const [, link] of prose(file).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:https?:|mailto:|#)/.test(link)) continue
      const target = new URL(link.split('#')[0], new URL(file, root))
      assert.ok(target.href.startsWith(root.href) && existsSync(target), file + ' broken link to ' + link)
    }
  }
})
