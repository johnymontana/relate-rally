# Working on Relate Rally

This guide applies throughout the repository. Start with the [README](README.md) and [decision index](docs/adr/README.md). Use the code and tests to confirm current behaviour. Read the relevant decisions before changing a data format, shared interface, runtime dependency, simulation rule or build pipeline.

## Search and retrieve decisions

The [Relate Markdown vault](docs/adr/README.md#query-the-graph) lives at `docs/adr`. The [ontology](docs/adr/ontology.yaml) describes its fields and links. This is the development record. The game uses separate in-memory graphs for routing and racing.

Use the [Relate CLI](https://relatedb.ai/) 1.6+ from the repository root. Query the Markdown directly in read-only mode. No import or running database is required. Check the version and inspect the schema when working on the vault itself.

```sh
relate --version
RELATE_PREVIEW=ontology relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl 'CALL db.ontology.get()'
```

1. Search by exact repository path and by topic. Check the [index](docs/adr/README.md#decision-index) for neighbouring decisions and alternative terms. Use lowercase for the topic parameter.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'file="src/graph/planner.js"' 'MATCH (a:ADR) WHERE $file IN a.governs RETURN a.name, a.title, a.status, a.availability ORDER BY a.name'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'term="surface"' 'MATCH (a:ADR) WHERE toLower(a.title) CONTAINS $term OR toLower(a.body) CONTAINS $term RETURN a.name, a.title ORDER BY a.name'
```

2. Read the full decision and its linked evidence. Follow outgoing prerequisites and incoming refinements or replacements. Keep the double quotes around each ID to preserve leading zeros.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'id="0005"' 'MATCH (a:ADR {name: $id}) RETURN a.title, a.status, a.availability, a.body'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'id="0005"' 'MATCH (a:ADR {name: $id})-[r]->(b:ADR) RETURN type(r), b.name, b.title, b.status ORDER BY b.name'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'id="0005"' 'MATCH (a:ADR)-[r]->(b:ADR {name: $id}) RETURN a.name, a.title, type(r), a.status ORDER BY a.name'
```

3. If the CLI is missing, search the same source files with `rg -ni 'surface|src/graph/planner\.js' docs/adr/ADR` and `rg -F '[[ADR/0005]]' docs/adr/ADR`. Read [ADR 0005](docs/adr/ADR/0005.md) directly. Report any graph checks you could not run.

## Reference, maintain and add ADRs

- Cite the governing ID and the specific rule in the change description and relevant guides. Link it relative to the referring file, for example `[ADR 0005](docs/adr/ADR/0005.md)` from the repository root or `[ADR 0005](0005.md)` inside another note. Mention review status if relying on a proposal.
- For a clarification, file move or implementation update, edit the existing Markdown, evidence, `governs` paths and `availability` together. Keep the ID and original rationale. Distinguish review (`proposed`, `accepted`, `rejected`, `superseded`) from implementation (`planned`, `implemented`, `historical`). Do not infer a maintainer decision from shipped code.
- Write a new record for a lasting choice, a compatible refinement or a replacement. Routine fixes need no new ADR. Close any writable vault session, then follow the [template](docs/adr/README.md#add-a-record). Increment the highest four-digit filename under `docs/adr/ADR/`. Never fill a numbering gap. Match the filename, quoted `name`, heading and index row. Include Context, Decision, Reason, Consequences and Evidence.
- Link from the new note to existing IDs. Use `DEPENDS_ON` for prerequisites, `REFINES` for compatible changes, and `SUPERSEDES` for replacements. Pair each typed YAML link such as `DEPENDS_ON: ["[[ADR/0004]]"]` with a normal Markdown link in the body. Update the [index](docs/adr/README.md#decision-index) and affected documentation in the same change.
- Start with `status: proposed`, omitting `decided` and `decided_by`. Only record review metadata and change the earlier record’s status after [maintainer review](docs/adr/README.md#review-and-replace). Keep superseded notes and original review history. State the scope of any partial replacement.
- Run `node --test tests/adr.test.js`, repeat the affected file, ID and link queries and check `git status --short`. Keep only Markdown and `ontology.yaml` in the vault under version control. Omit local Relate state, locks, generated views, logs and editor settings.

## Project checks

Use Node.js 22.12+ and npm. Run `npm ci` for a fresh checkout, `npm run dev` to develop and `npm test -- --test-isolation=none` for the full suite.

- For [area selection and terrain](src/geo/README.md), verify polygon clips, overpass junctions, elevation and fallback labels. See [ADR 0002](docs/adr/ADR/0002.md) and [ADR 0003](docs/adr/ADR/0003.md).
- For [planning and racing](src/graph/README.md), distinguish the [complete network](docs/adr/ADR/0004.md), [sampled route search](docs/adr/ADR/0005.md), [active stage](docs/adr/ADR/0006.md) and [saved data](docs/adr/ADR/0007.md). Verify old saves, reversing and mixed surfaces.
- For physics and rendering, check [distance and timing](docs/adr/ADR/0008.md), [surface changes](docs/adr/ADR/0009.md) and [detail levels](docs/adr/ADR/0010.md). Follow the [Blender guide](art/README.md) and [ADR 0016](docs/adr/ADR/0016.md) when updating a vehicle. Regenerate the GLB and packed scene together.
- For phone controls, preserve per-pointer ownership, independent pedals and tick timing in proposed [ADR 0017](docs/adr/ADR/0017.md). Exercise the practice area and race, including interrupted gestures, orientation, sensor denial and manual shifts. Keep the input replay and [browser gestures](scripts/phone.mjs) in both builds’ test coverage.
- For handling, preserve the axle grip and driver overrides in proposed [ADR 0018](docs/adr/ADR/0018.md). Check surface transitions, threshold and trail braking, pedal overlap, flicks, rear lock, opposite lock and all four stages on each profile. Keep coaching optional, local and free of database work during physics steps as proposed in [ADR 0019](docs/adr/ADR/0019.md). Verify cancellation, mixed surfaces, comparison and deletion separately from personal bests.
- For player-facing or packaging changes, build with `npm run build` then `npm run portable`. Run `npm run smoke` and `npm run smoke -- --portable` with Playwright Chromium. Check affected controls on a narrow viewport. See [ADR 0001](docs/adr/ADR/0001.md).
- Keep [CI](.github/workflows/ci.yml) in sync with new test commands. Preserve the main-push job name required by Vercel and let CI alone advance `vercel-production` after all tests pass. See [ADR 0015](docs/adr/ADR/0015.md).
