# Regional inputs and source permissions

[Proposed ADR 0024](adr/ADR/0024.md) applies to both the static site and the standalone game. Open **Sources & coverage** when inspecting a course or **Sources and permissions** in the saved stage details. Capture dates, survey precision and vertical references remain unknown where the provider metadata was unavailable. A grid pitch describes the spacing of samples.

## Data that leaves the browser

- Submitted non-local names go to Nominatim with q, format and limit. Typing searches only local names. The browser caches results in memory and rate limits submissions.
- Visible street tiles use OpenStreetMap tile coordinates. Tiles stay outside the downloadable pack. No bulk download or offline prefetch runs.
- The local planner reads Turini files. For a live selection, Overpass receives a rectangle expanded by 180 m. Under [proposed ADR 0059](adr/ADR/0059.md) the same request can go to the three public instances listed in [providers.js](../src/geo/providers.js) when the first is slow or fails. Height and image requests use a rectangle expanded by 350 m. Providers receive bounds or tile coordinates plus the layer and format options. Providers also see normal connection metadata.
- Personal bests, settings, coaching, player names and recorded drives are outside the request and pack schemas. The course ledger records product and method without saving request URLs.

## Product and delivery decisions

The [registry](../src/geo/releases.js) distinguishes lookup, local caching, analysis, derivatives and redistribution. These are the uses approved for this game. A live provider entry grants no pack permission. Unknown products fail the distribution gate. Recheck terms on a change of release, delivery service or provider rules.

| Reviewed inputs | Retention and required credit |
| --- | --- |
| OpenStreetMap Turini network and preset roads | ODbL 1.0. Keep the attribution and downloadable source database including both snapshots. |
| IGN LiDAR HD terrain and height, BD TOPO and BD ORTHO | Licence Ouverte 2.0. Retain IGN, product names and access dates. The ground, smoothed road and canopy are distinct products. |
| [Overture Base infrastructure](infrastructure.md), 2026-12-16.0 | © OpenStreetMap contributors, ODbL 1.0. Keep the separate infrastructure database download in the web and portable credits. |
| Reviewed Overture Places point from Meta, 2026-12-16.0 | Include CDLA Permissive 2.0 in the [credits](../public/geo/credits.html). The regional pack omits Overture Buildings. Preserve the comparison and reason for choosing the IGN height in the [M70 review](m70.md#scope-of-the-evidence). |
| Other regions | The existing IGN, USGS 3DEP, Mapzen and EOX live products remain outside the regional release. See the [map notices](../public/geo/credits.html). |

The field ledger indexes input IDs, releases and affected assets. Width, surface, building height and image methods are available to the stage queries. Use `affectedAssets(ledger, id, release)` for a release-specific lookup. A withdrawn image or a failed decode leaves a playable course with a removal record. The original database entry is unchanged until a user saves or removes it. Old courses without a ledger continue to open.

## Rebuild, review and rollback

1. Acquire inputs separately. Follow [Turini preparation](../src/geo/README.md#turini) for OSM, terrain and aerials, and [M70 extraction](m70.md#refreshing-the-extract) for the reviewed summit layers. Pin the provider release, coverage, licence, query and access dates before replacing a file. Use the existing OSM node IDs for the whole region. Keep the 40-cell terrain tile index and 10 m background grid together. Longitude and latitude are in CRS84 order, elevations in metres.
2. Run `node scripts/region.mjs --write` on the reviewed local files. The [manifest](../src/geo/turini-pack.json) records versions, bounds, hashes, byte counts, terrain layout, source keys, required notices and credits digest. File layout and limits describe this specific Turini pack. Per-layer decoded limits cover raster payload or uncompressed JSON bytes, excluding JavaScript objects and GPU memory.
3. Run `node scripts/region.mjs`, review the manifest diff and run the [regression protocol](turini-benchmark.md). Vite checks it again for web and standalone builds, including extra files under public/geo. Unreviewed files stop publication. The [reader](../src/geo/region.js) checks layer support, handles host gzip decoding for the road snapshot and reports partial or missing detail. A malformed optional image falls back to the ordinary material. Unsupported required content rejects the candidate before saving.
4. Publish through normal CI. A single immutable snapshot ships in a build. To roll back, revert the pack, registry and associated fixture changes together in a reviewed PR and deploy the last valid version through CI. Never change the production branch by hand. Saved facts retain their original source records.

## Roadside imagery

[Proposed ADR 0045](adr/ADR/0045.md) checks the crop and suppresses image color under mapped geometry. See the [landmark offsets, fallback rules and texture costs](terrain-color.md).

[Proposed ADR 0039](adr/ADR/0039.md) adds optional tiles over the summit. The IGN BD ORTHO WMS response uses CRS84 with longitude first. On 26 December 2026 we requested [this 2560 × 1536 JPEG](https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ORTHOIMAGERY.ORTHOPHOTOS&STYLES=&CRS=CRS:84&BBOX=7.380,43.975,7.396,43.982&WIDTH=2560&HEIGHT=1536&FORMAT=image/jpeg). Approximately 0.5 m describes the requested sample spacing. Capture date and native resolution are unknown. Apply the IGN Open Licence and attribution in the [credits](../public/geo/credits.html).

Save the reviewed response outside the repo. Run `node scripts/pack-aerial.mjs /path/to/response.jpg` with GDAL 3.10.3, then `node scripts/region.mjs --write` if updating the manifest. The offline cutter rejects changed source bytes. Review any new source, encoder, bounds, digests and permissions together. Normal builds use the checked-in binary and index and need no GDAL.

The 50 m buffer is measured either side of the selected road. A tile can extend past this distance. The [worker](../src/geo/corridor.js) converts the buffered polygon, including holes, to tile coordinates and calls spatially-relate 0.5.0 `planWindows`. Converting each axis separately avoids losing exact boundary contacts when the two pixel pitches differ ([#251](https://github.com/johnymontana/spatially-relate/issues/251)). Group up to four contiguous misses per request. A short or oversized response, a full 200, an invalid Content-Range or a tile digest mismatch stops the read. A 429 sets a retry delay. There is no automatic fallback to a larger download. The page keys verified bytes by pack and tile digests and byte span. Private, no-store and no-cache responses are excluded. Retry on the same page to reuse eligible bytes. Vite preview sends no-cache.

Run `node --test src/geo/aerial.test.js` for the real ascent, synthetic folds, cancellation and failure cases. The ascent needs 19 of 60 tiles, 234,849 bytes over seven cold ranges versus 714,941 bytes for the full image. A cacheable repeat needs zero bytes. Decoding one tile at a time into the cropped atlas requires up to 8,126,464 bytes of RGBA pixels. The texture including estimated mip levels adds 10,485,760 bytes. These are allocation estimates excluding browser internals, existing assets and driver overhead. The optional read creates no extra WASM heap or Parquet footer. User limits are 64, 256 or 768 KiB, with 16 MiB decoded and 21 MiB texture ceilings. A low storage estimate blocks starting. A failed save rolls back and the player can remove detail before retrying.
