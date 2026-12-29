# Regional provider comparison

Open **Sources & coverage** in the inspector. Check the road label, mapped metres, surface evidence, places, base elevation grid, image, attempted downloads and failures separately. Zero linked places means coverage is unknown. A practice line earns zero mapped distance. A generated elevation cannot establish a real climb. The counts follow the driven line, so a return visit counts again.

[Proposed ADR 0050](adr/ADR/0050.md) refines [the regional ledger](adr/ADR/0024.md). A bounding box identifies a service worth trying. It cannot certify coverage or accuracy.

## Repeat the field comparison

Run `node scripts/regional-checks.mjs` with Playwright Chromium or set `CHROMIUM_PATH`. This manual check contacts the public providers for four fixed selections. The Turini case uses the offline pack. Run the test suite for network-free controls. Keep live runs infrequent.

The [script](../scripts/regional-checks.mjs) fixes the longitude/latitude rectangles, 2 km goal, other preferences unrestricted and planner seed 93712. Use a fresh browser context per row and leave the default timeouts unchanged. The M70 case enables the summit join. The script uses spatially-relate [raster.points](../scripts/regional-raster.js) for independent bilinear reads at the final line coordinates in the course's tangent frame. Turini checks its 10 m background grid here. See [the fine-grid experiment](terrain-fit.md) for the 1 m corridor.

Chromium 156.0.8078.79 on Linux with spatially-relate 0.4.0, 2026-12-26 UTC. One run per row. Width and surface count mapped or confirmed evidence, excluding assisted and edited values. Ground shows valid reads divided by queries and the sampled height range in metres. Different products have unverified vertical references. These are coverage checks. There are no independent survey controls in this comparison.

| Area | OSM driven m | Width m | Surface m | Ground | Base imagery | Linked places |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| Turini M70, France | 1,691 | 1,011 | 153 | IGN 634/634, 1,525–1,666.2 | IGN | 1 |
| Mount Hood forest, US | 2,000 | 0 | 212 | Mapzen 743/743, 1,056.9–1,141.8 | none | 0 |
| Sospel town, France | 1,976 | 329 | 919 | IGN 747/747, 339.2–464.9 | IGN | 0 |
| Flevoland farmland, Netherlands | 1,994 | 0 | 1,926 | Mapzen 742/742, −5.9–0.9 | EOX 2017 | 0 |
| Sparse interior, Iceland | 1,997 | 0 | 0 | Mapzen 742/742, 985.7–999.6 | EOX 2017 | 0 |

The Turini version was `turini-6d4d1aae80281349`. The first three live Overpass timestamps were 05:46:51 UTC and Iceland was 05:47:44 UTC. Live releases can change. Unversioned sources retain an unknown release. Service responses and raw photos stay outside the repository.

| Area | Roads B | Elevation B | Base image B | Outcome |
| --- | ---: | ---: | ---: | --- |
| Turini | 68,891 | 6,013,249 | 1,001,774 | Pinned file lengths. Summit evidence adds 12,986 B and the optional [aerial corridor](regional-packs.md#roadside-imagery) took 234,849 B. |
| Mount Hood | 93,734 | 130,858 | 1,082 | One Mapzen tile. USGS unreadable in this browser run. EOX failed image screening. |
| Sospel | 217,027 | 2,968,288 | 608,740 | Both national products returned complete grids. |
| Flevoland | 37,258 | 148,849 | 13,251 | Two Mapzen tiles retained below-sea-level elevations. |
| Iceland | 14,204 | 395,852 | 10,938 | Four Mapzen tiles. Keep surface estimates marked uncertain. |

Live bytes count response body chunks accepted by the browser before image and elevation decoding. They exclude headers, HTTP compression differences, unreadable error bodies, map tiles, place search, client code, previous pin searches and requests outside the generation. A stopped request can still cost bandwidth. No paid access was used. No warm-cache saving is assumed. The physical pack sizes are separate from live browser measurements.

### Observations and decisions

- The first US selection (−121.785, 45.310, −121.762, 45.322) had no connected route of 300 m. Keep the wider documented US 26 window. A successful empty response asks for another selection. A failed road service can offer a clearly marked practice route unless pins require real roads.
- Mount Hood 3DEP timed out once and was unavailable on the final browser run, including the diagnostic retry. A separate direct request with identical parameters returned HTTP 200, a 6,293,030 B TIFF. The existing decoder read 1,487 × 1,012 float32 cells from 965.1 to 1,542.8 m across the whole rectangle. The file SHA-256 was `c07e1da6ccc354bbc4ef8e40a0505b190ab6fc379c3b681d86d98515d4aaa96e`. Keep the bounded national attempt and whole-area fallback. This gives no evidence of better route accuracy.
- Earlier Flevoland and Iceland runs received Terrarium data but fell back to simulated elevations. A photo check rejected or tried to profile a numeric tile. Decode raw channels without photographic checks, validate dimensions, alpha and values, then resample the Web Mercator rows. Both now have real ground. This can affect newly planned routes. Frozen courses retain their existing line and heights. The builder now uses spatially-relate 0.5.0 `terrariumReader` to assemble a window across tile boundaries. [Tests](../src/geo/providers.test.js) check negative and fractional heights, transparent cells and out-of-range values across four synthetic tiles.
- Retain OSM as the only routable network. See [the Overture comparison](transportation.md). Reviewed Overture Places, Base, and IGN building and vegetation evidence stay inside their separate pack extents. A zero count elsewhere carries no negative evidence. [WorldCover](https://esa-worldcover.org/en/data-access) 2021 and US local imagery including NAIP remain off. We lack tested corridor delivery, cost and alignment evidence for these products. The AWS NAIP delivery path requires requester billing. No new public endpoint or token is introduced.

## Rollout and rollback

[Live capabilities](../src/geo/providers.js) resolve once for the padded area. The [release ledger](../src/geo/releases.js) gates lookup, derivation and browser storage independently of redistribution. See [Map credits](../public/geo/credits.html) for the provider terms. Browser CORS support is required. No layer has a guaranteed service level. Native survey resolution is unknown unless explicitly recorded. A requested 1 m pitch can increase to fit the pixel limit.

| Layer | Provider and maximum response | Next choice |
| --- | --- | --- |
| Roads | OSM Overpass 16 MiB across up to three public instances ([proposed ADR 0059](adr/ADR/0059.md)) | Labelled practice or error for pinned routes |
| Terrain | IGN LiDAR HD or USGS 3DEP 12 MiB, up to 1,536 px per side | Mapzen 4 MiB total, then simulated |
| Image | IGN BD ORTHO 8 MiB, up to 2,048 px per side | EOX 2020 4 MiB ([proposed ADR 0060](adr/ADR/0060.md)), then standard scenery |
| Requested landscape goals | OSM Overpass 4 MiB across the same instances | Unknown coverage |

Disable a product or a layer for a live build with e.g. `buildStage(ring, { providers: { disabled: ['USGS 3DEP', 'imagery'] } })`. Set its service entry's `enabled` to false to hold it in a release. An explicit ISO expiry at or before the build time or an invalid expiry excludes it. Null means no fixed expiry is recorded. Review again when a service, release or terms change. A layer switch cannot authorize an unreviewed source. The local pack has separate [withdrawal and rollback rules](regional-packs.md). Summit detail and roadside imagery are optional.

The client never joins two elevation products. Reject incomplete grids, out-of-bounds requests, unsupported vertical references and partial HTTP bodies. Unknown datums are usable only within a single product. Image brightness screening can reject snow or miss cloud. A provider can return a plausible but incomplete image. The screen cannot confirm capture dates or verify alignment outside the [summit controls](terrain-color.md).

For a delivery regression, disable that method, rerun the five cases and compare the recorded sources. Restore the prior tested app and pack together through main CI if needed. The pre-change baseline is `b3ffe238357054a24ef4c43cbf674ba23be1598c`, where global numeric tiles can fall back to simulation. Never re-fetch a grid to load an existing save. Tests cover rate limits, shared budgets, release expiry, partial coverage, invalid cells, a constant tile, missing [range support](../src/geo/aerial.test.js), cancellation and replay in both builds. Hold wider default changes for [device measurements](https://github.com/johnymontana/relate-rally/issues/33).
