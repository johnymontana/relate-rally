# Architecture decision records

Relate Rally stores design decisions in a [Relate Markdown vault](https://relatedb.ai/docs/guides/storage/obsidian-vault/). Start with the [game overview](../../README.md) and [agent guide](../../AGENTS.md). The [freestyle-biathlon vault](https://github.com/johnymontana/freestyle-biathlon/tree/main/docs/adr) supplies the format. Numbers, decisions and review history belong to Relate Rally.

## Decision index

| ID | Area | Decision |
| --- | --- | --- |
| [0001](ADR/0001.md) | Distribution | Deliver the same browser game as a static site and a standalone HTML file |
| [0002](ADR/0002.md) | Geography | Clip OpenStreetMap roads to the selected area and preserve junctions |
| [0003](ADR/0003.md) | Terrain | Sample elevation across the road network before choosing a course |
| [0004](ADR/0004.md) | Graph | Load the full selected road network into a temporary Relate graph |
| [0005](ADR/0005.md) | Routing | Route in Cypher and rank both directions against four course preferences |
| [0006](ADR/0006.md) | Graph | Build a separate Relate stage graph for the driving line, pace notes and timing |
| [0007](ADR/0007.md) | Storage | Persist custom courses and personal bests in browser IndexedDB |
| [0008](ADR/0008.md) | Simulation | Step the car at 120 Hz in coordinates relative to the stage |
| [0009](ADR/0009.md) | Simulation | Use the same surface boundaries for tyre grip and road materials |
| [0010](ADR/0010.md) | Rendering | Concentrate Three.js terrain detail around the racing line |
| [0011](ADR/0011.md) | Assets | Export Blender cars as GLBs with shared wheel and brake bindings |
| [0012](ADR/0012.md) | Audio | Drive a local Web Audio engine loop from the car’s RPM and throttle |
| [0013](ADR/0013.md) | Tooling | Keep architecture decisions in a versioned Relate Markdown vault |
| [0014](ADR/0014.md) | Distribution | Build the production site on Vercel from GitHub main |
| [0015](ADR/0015.md) | Distribution | Gate Vercel builds on the full GitHub Actions suite |
| [0016](ADR/0016.md) | Assets | Pack each livery into its Blender scene and game model |
| [0017](ADR/0017.md) | Simulation | Sample independent driving controls on the physics clock |
| [0018](ADR/0018.md) | Simulation | Share tyre grip between braking, drive and cornering at each axle |
| [0019](ADR/0019.md) | Graph | Local driving telemetry and stage coaching |
| [0020](ADR/0020.md) | Graph | Attach measured M70 sections and summit landmarks to a custom stage |
| [0021](ADR/0021.md) | Graph | Measure nearby buildings with spatially-relate in an isolated worker |
| [0022](ADR/0022.md) | Graph | Compile geographic evidence by visit for the race and section inspector |
| [0023](ADR/0023.md) | Graph | Pin Turini geometry and measure recognition separately from rendering |
| [0024](ADR/0024.md) | Distribution | Pin regional inputs and retain field credits with each course |
| [0025](ADR/0025.md) | Graph | Calibrate directed source visits against the final driving samples |
| [0026](ADR/0026.md) | Storage | Freeze offline driving samples and scope comparisons to compatible revisions |
| [0027](ADR/0027.md) | Simulation | Separate observed surface evidence from the playable material |
| [0028](ADR/0028.md) | Simulation | Use a common road cross section for pavement, contact and recovery |
| [0029](ADR/0029.md) | Rendering | Keep one physical footprint for places, wings and courtyards |
| [0030](ADR/0030.md) | Graph | Measure roadside canopy by visit and preserve gaps in cover |
| [0031](ADR/0031.md) | Graph | Reserve roadside footprints without adding race connections |
| [0032](ADR/0032.md) | Graph | Keep directional sight estimates separate from verified calls |
| [0033](ADR/0033.md) | Graph | Attach optional geographic context to existing bend calls |
| [0034](ADR/0034.md) | Graph | Compare a bounded shortlist by shared physical road distance |
| [0035](ADR/0035.md) | Graph | Rank optional course goals by supported intervals in driving order |
| [0036](ADR/0036.md) | Routing | Route ordered pins and locked spans in a temporary clipped graph |
| [0037](ADR/0037.md) | Routing | Trim recordings locally before disclosing a road search area |
| [0038](ADR/0038.md) | Distribution | Share compiled modules across disposable course workers |
| [0039](ADR/0039.md) | Terrain | Load verified aerial tiles along the selected road |
| [0040](ADR/0040.md) | Geography | Evaluate one complete road provider per network |
| [0041](ADR/0041.md) | Geography | Keep source matches separate from reviewed measurements |
| [0042](ADR/0042.md) | Terrain | Fit and freeze optional finalist elevations in the original road frame |
| [0043](ADR/0043.md) | Terrain | Control crossing grades by source interval before freezing the race line |
| [0044](ADR/0044.md) | Terrain | Place infrastructure once and retain its possible approaches |
| [0045](ADR/0045.md) | Rendering | Check imagery registration and tint only exposed terrain |
| [0046](ADR/0046.md) | Graph | Keep ground observations local and retract their support independently |
| [0047](ADR/0047.md) | Rendering | Separate synthetic camera checks from surveyed landmark approval |
| [0048](ADR/0048.md) | Graph | Recommend practice only within an explicit route comparison |
| [0049](ADR/0049.md) | Graph | Replay local corrections on a copy against directed source ranges |
| [0050](ADR/0050.md) | Terrain | Select complete regional elevation products and account for layer delivery |
| [0051](ADR/0051.md) | Rendering | Budget optional terrain textures before preparing a scene |
| [0052](ADR/0052.md) | Graph | Require complete blinded M70 controls before reporting success |
| [0053](ADR/0053.md) | Rendering | Compile Malmö streets and landmarks in the driving frame |
| [0054](ADR/0054.md) | Simulation | Race a fixed winter surface profile on Pikes Peak Highway |
| [0055](ADR/0055.md) | Simulation | Isolate revised handling and validate driving controls with replays |
| [0056](ADR/0056.md) | Graph | Locate each pass by a landmark on the driven distance axis |
| [0057](ADR/0057.md) | Simulation | Enable the four driving defaults while preserving saved choices |
| [0058](ADR/0058.md) | Distribution | Install the hosted game and launch a complete build offline |
| [0059](ADR/0059.md) | Geography | Hedge live road lookups across public Overpass instances |
| [0060](ADR/0060.md) | Rendering | Use the non-commercial 2020 Sentinel-2 mosaic for live imagery |
| [0061](ADR/0061.md) | Distribution | Count hosted page views with cookieless Vercel Web Analytics |

Read `status` for the review outcome and `availability` for what has shipped. The initial records describe work already present in the code. They remain proposals until maintainer review.

## Query the graph

Use the [Relate CLI](https://relatedb.ai/) 1.6 or newer from the repository root. The examples were checked with 1.7.0. Read-only Markdown queries work on a fresh checkout without a server, database initialization or import. The [ontology](ontology.yaml) describes each `ADR` node, the `governs` path list and the three supported relationships. If the CLI is unavailable, browse [ADR/](ADR/) or search with `rg`.

List records and retrieve a complete note. Keep the inner double quotes so the ID stays a string.

```sh
relate --version
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR) RETURN a.name, a.title, a.status, a.availability ORDER BY a.name LIMIT 30'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'id="0005"' 'MATCH (a:ADR {name: $id}) RETURN a.title, a.status, a.availability, a.body'
```

Find records by topic, implementation area or exact repository path. For example, `src/graph/planner.js` participates in the network import, route ranking and surface transitions.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'term="cypher"' 'MATCH (a:ADR) WHERE toLower(a.title) CONTAINS $term OR toLower(a.body) CONTAINS $term RETURN a.name, a.title ORDER BY a.name LIMIT 20'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR {area: "simulation", availability: "implemented"}) RETURN a.name, a.title ORDER BY a.name LIMIT 20'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'file="src/graph/planner.js"' 'MATCH (a:ADR) WHERE $file IN a.governs RETURN a.name, a.title ORDER BY a.name LIMIT 20'
```

Trace prerequisites from the route planner and incoming references to the network graph. Check incoming `SUPERSEDES` links and the replacement's review status before relying on an older rule.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR {name: "0005"})-[:DEPENDS_ON]->(b:ADR) RETURN b.name, b.title ORDER BY b.name LIMIT 20'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'id="0004"' 'MATCH (a:ADR)-[r]->(b:ADR {name: $id}) RETURN a.name, type(r), a.status, a.title ORDER BY a.name LIMIT 20'
```

## Add a record

1. Check earlier records, the source and tests. Write a new decision for a lasting change to architecture, a shared contract or a design trade-off. Routine fixes can stay in the change description.
2. Find the highest numbered file in `docs/adr/ADR/`. Increment that number and pad to four digits. Recheck for collisions after merging concurrent work. Leave gaps alone and never recycle IDs.
3. With any writable vault session closed, create `ADR/NNNN.md`. Use the template below. Match the ID in the filename, quoted `name`, heading and index. Keep the heading title identical to `title`.
4. Choose an existing area where possible. List the repository-relative files this decision governs. Give evidence with working links to code, tests, data or documentation. Omit unused relationship fields. For each typed target add a readable Markdown link in the body as well.
5. Add one row to the index in numeric order. Reference the record in the affected documentation and change description, and [verify the vault](#verify).

```markdown
---
type: ADR
name: "NNNN"
title: "Short decision title"
status: proposed
area: routing
availability: planned
governs:
  - src/graph/planner.js
DEPENDS_ON:
  - "[[ADR/0004]]"
---

# ADR NNNN — Short decision title

## Context

Describe the problem and the constraints.

## Decision

State the rule or contract and where it applies.

## Reason

Explain why this approach fits and what alternatives cost.

## Consequences

Explain limitations, compatibility and checks for future changes.

## Evidence

[Planner](../../../src/graph/planner.js) · [ADR 0004](0004.md)
```

## Review and replace

| Outgoing link | Target |
| --- | --- |
| `DEPENDS_ON` | A prerequisite the decision relies on |
| `REFINES` | An earlier rule that still applies with this additional detail |
| `SUPERSEDES` | A decision this one replaces in full or in part |

- Start at `status: proposed` and omit `decided` and `decided_by`. A maintainer's recorded acceptance or rejection changes the status to `accepted` or `rejected`. Add `decided: "YYYY-MM-DD"` and `decided_by: maintainer`, explain the result under Reason and link the review when available. Use `"not recorded"` only for unknown historical review metadata.
- When a replacement is accepted, mark the earlier decision `superseded` and preserve its ID, original review metadata and rationale. For partial replacements, say which provisions still apply. A proposed replacement alone leaves the previous status unchanged.
- Maintain `availability` independently as `planned`, `implemented` or `historical`. Update evidence and governed paths when files move. Preserve historical context when a file retires by linking the relevant revision and listing current evidence in `governs`.

## Verify

Run `npm ci` after checkout and `node --test tests/adr.test.js` after vault changes. The local checks cover the ontology, index, fields, evidence and link targets. When the Relate CLI is on the path the test also compares the query results with the Markdown. Re-run the affected lookups above. The first query below should return no rows. The second shows the relationship totals.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR) WHERE a.title IS NULL OR a.body IS NULL RETURN a.name ORDER BY a.name'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR)-[r]->(b:ADR) RETURN type(r) AS link, count(*) AS total ORDER BY link'
```

Version the Markdown and `ontology.yaml` together. Exclude Relate state, locks, generated views, logs and editor settings. The browser game uses separate [runtime graphs](../../src/graph/README.md).
