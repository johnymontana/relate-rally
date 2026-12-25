# Regional inputs and source permissions

[Proposed ADR 0024](adr/ADR/0024.md) applies to both the static site and the standalone game. Open **Sources & coverage** when inspecting a course or **Sources and permissions** in the saved stage details. Capture dates, survey precision and vertical references remain unknown where the provider metadata was unavailable. A grid pitch describes the spacing of samples.

## Data that leaves the browser

- Submitted non-local names go to Nominatim with q, format and limit. Typing searches only local names. The browser caches results in memory and rate limits submissions.
- Visible street tiles use OpenStreetMap tile coordinates. Tiles stay outside the downloadable pack. No bulk download or offline prefetch runs.
- The local planner reads Turini files. For a live selection, Overpass receives a rectangle expanded by 180 m. Height and image requests use a rectangle expanded by 350 m. Providers receive bounds or tile coordinates plus the layer and format options. Providers also see normal connection metadata.
- Personal bests, settings, coaching, player names and recorded drives are outside the request and pack schemas. The course ledger records product and method without saving request URLs.

## Product and delivery decisions

The [registry](../src/geo/releases.js) distinguishes lookup, local caching, analysis, derivatives and redistribution. These are the uses approved for this game. A live provider entry grants no pack permission. Unknown products fail the distribution gate. Recheck terms on a change of release, delivery service or provider rules.

| Reviewed inputs | Retention and required credit |
| --- | --- |
| OpenStreetMap Turini network and preset roads | ODbL 1.0. Keep the attribution and downloadable source database including both snapshots. |
| IGN LiDAR HD terrain and height, BD TOPO and BD ORTHO | Licence Ouverte 2.0. Retain IGN, product names and access dates. The ground, smoothed road and canopy are distinct products. |
| Reviewed Overture Places point from Meta, 2026-12-16.0 | Include CDLA Permissive 2.0 in the [credits](../public/geo/credits.html). No Overture Buildings or Base geometry is distributed. Preserve the comparison and reason for choosing the IGN height in the [M70 review](m70.md#scope-of-the-evidence). |
| Other regions | The existing IGN, USGS 3DEP, Mapzen and EOX live products remain outside the regional release. See the [map notices](../public/geo/credits.html). |

The field ledger indexes input IDs, releases and affected assets. Width, surface, building height and image methods are available to the stage queries. Use `affectedAssets(ledger, id, release)` for a release-specific lookup. A withdrawn image or a failed decode leaves a playable course with a removal record. The original database entry is unchanged until a user saves or removes it. Old courses without a ledger continue to open.

## Rebuild, review and rollback

1. Acquire inputs separately. Follow [Turini preparation](../src/geo/README.md#turini) for OSM, terrain and aerials, and [M70 extraction](m70.md#refreshing-the-extract) for the reviewed summit layers. Pin the provider release, coverage, licence, query and access dates before replacing a file. Use the existing OSM node IDs for the whole region. Keep the 40-cell terrain tile index and 10 m background grid together. Longitude and latitude are in CRS84 order, elevations in metres.
2. Run `node scripts/region.mjs --write` on the reviewed local files. The [manifest](../src/geo/turini-pack.json) records versions, bounds, hashes, byte counts, terrain layout, source keys, required notices and credits digest. File layout and limits describe this specific Turini pack. Per-layer decoded limits cover raster payload or uncompressed JSON bytes, excluding JavaScript objects and GPU memory.
3. Run `node scripts/region.mjs`, review the manifest diff and run the [regression protocol](turini-benchmark.md). Vite checks it again for web and standalone builds, including extra files under public/geo. Unreviewed files stop publication. The [reader](../src/geo/region.js) checks layer support, handles host gzip decoding for the road snapshot and reports partial or missing detail. A malformed optional image falls back to the ordinary material. Unsupported required content rejects the candidate before saving.
4. Publish through normal CI. A single immutable snapshot ships in a build. To roll back, revert the pack, registry and associated fixture changes together in a reviewed PR and deploy the last valid version through CI. Never change the production branch by hand. Saved facts retain their original source records.
