# Registered terrain color

Build the M70 ascent and open the driver view. Compare 874, 924, 955, 991, 1,024 and 1,063 m before and after adding **Roadside imagery** with 256 KiB. Check the apron, both building edges, the open hillside, shadow boundaries and the skyline. Reverse, save and reopen offline. [Proposed ADR 0045](adr/ADR/0045.md) keeps color separate from road dimensions, material, collision and timing.

## Source decisions

As reviewed 26 December 2026, local permissions and live service permissions are distinct under [proposed ADR 0024](adr/ADR/0024.md). Recheck terms on product, host or release changes.

| Product | Coverage, acquisition and decision |
| --- | --- |
| [IGN BD ORTHO](https://www.data.gouv.fr/datasets/bd-ortho-r) | France, © IGN, Licence Ouverte 2.0. The [pinned pack](regional-packs.md#roadside-imagery) uses a roughly 3 m background and an optional 0.5 m summit mosaic. Live WMS starts at 1 m requested pitch and caps the long side at 2,048. Neither the capture date nor the native resolution is known from this response. |
| [EOX Sentinel-2 cloudless](https://tiles.maps.eox.at/wms?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1) | Only `s2cloudless-2020` is selected under [proposed ADR 0060](adr/ADR/0060.md). EOX IT Services GmbH, modified Copernicus Sentinel data 2020, [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), for non-commercial use only. The earlier `s2cloudless-2017` mosaic, CC BY 4.0, returned blank images for much of the world. Use 10 m RGB for broad color, at most 1,536 px per edge. No automatic switch between mosaics. |
| [USDA NAIP on AWS](https://registry.opendata.aws/naip/) | US coverage varies by state and year. The registry lists public domain with attribution and Requester Pays access. Hold until a reviewed delivery path can pin the specific capture, ground resolution and costs without client credentials. USGS 3DEP can still supply elevation. |
| [IGN terrain and live alternatives](../src/geo/README.md) | The summit uses 1 m LiDAR HD where present and the 10 m background elsewhere. The larger view uses coarse triangles. A missing photograph cannot select a different DEM. No additional provider is contacted by the shader. |

The live path independently checks lookup, caching and derivation permissions. The French rectangle is a candidate filter. A failed response, wrong dimensions or unusable image tries the permitted global fallback, then procedural terrain. Cancellation stops the chain. On each decoded image or optional tile, a 16 × 16 probe rejects less than 75% valid alpha, less than five levels of brightness variation or over 65% near-white neutral samples. This conservative screen can reject snow and miss scattered cloud. No provider cloud mask is available. A bad optional tile drops the enhancement. Unrequested cells stay transparent. The standard scene and route remain available.

## Independent landmark check

The [index](../src/geo/aerial-index.json) pins the original 2,560 × 1,536 CRS84 JPEG and cut pack by SHA-256. Compare manually picked visible roof corners to the corresponding [BD TOPO footprint](../src/geo/m70.json) vertices without fitting a warp. Columns and rows start at zero at the upper left. Compare (col + 0.5, row + 0.5) against fractional pixel coordinates from the outer image bounds. Convert longitude errors with 111,320 × cos(latitude) m/degree and latitude with 111,132 m/degree.

| IGN building suffix | Vertex | Column | Row | Error px | Error m |
| --- | ---: | ---: | ---: | ---: | ---: |
| 328055974 | 0 | 1843 | 1074 | 1.32 | 0.66 |
| 328055978 | 3 | 1797 | 870 | 1.79 | 0.90 |
| 328055979 | 5 | 1932 | 884 | 0.13 | 0.07 |
| 328055997 | 6 | 1826 | 827 | 3.45 | 1.75 |
| 2008995972 | 3 | 1542 | 1116 | 3.58 | 1.81 |
| 2008995970 | 10 | 1766 | 920 | 1.25 | 0.63 |

Manual picking, roof overhang, acquisition dates and correlations between IGN products limit this comparison. It checks the summit mosaic only. It does not establish surveyed accuracy. Refuse detail when any residual exceeds 3 m or the release, tile selection, crop bounds or canvas size is inconsistent. Repeat on restore. Test a deliberate 0.00012° shift, missing data and cloud-like returns with `node --test src/geo/registration.test.js`.

The spatially-relate corridor selects 19 of 60 tiles. The [registration checks](../src/geo/registration.js) use spatially-relate 0.5.0 `registration` for pixel and angular residuals and `cropGrid` for the expected image bounds. Rally applies the metre conversion and acceptance limit. One mipmapped sRGB atlas per layer is shared by all patches, capped at 1,536 px on Low and 3,072 on High. JPEG reduces transfer size. These inputs lack a GPU-compressed variant. Alpha and boundary fades limit seams. The terrain uses slope, known clearings and distance to vary tint. Near the road, coverage starts 4 m outside the graded width and ramps over 9 m. Occupied ground including buildings, water and paved areas suppresses the photo. The shader clips brightness and limits chroma before scene lighting. An unmapped object may still influence tint.

The outer ring adds 96 m per side. Coarse endpoints control finer patch edges, with shared world-space lighting normals separate from the vertical skirts. The shadow camera remains local. Low disables dynamic shadows. No additional collision meshes are built.

## Reproduction and cost

Run `node scripts/terrain-color.mjs` with Playwright Chromium or set `CHROMIUM_PATH`. Inspect the 36 JPEGs and metrics under `dist/terrain-color`. Each scene renders six reference views followed by 20 synchronized samples every 5 m from 924 m. The timer includes a blocking pixel readback. The texture estimate counts RGBA8 and all mip levels, excluding decoded canvases, driver overhead and unrelated resources.

This run used headless Chromium with SwiftShader, 800 × 450, one 4-vCPU Linux container shared with builds and other browser tests. Timing varied with concurrent load. The samples are diagnostics only. Repeat on isolated devices before judging differences or enabling higher defaults.

| Quality | Layers | Estimated image MiB | Median ms | p95 ms | Rendered textures |
| --- | --- | ---: | ---: | ---: | ---: |
| low | none | 0.00 | 393.0 | 414.5 | 15 |
| high | none | 0.00 | 1636.8 | 4515.2 | 16 |
| low | base | 11.08 | 489.9 | 561.0 | 16 |
| high | base | 31.74 | 3556.1 | 4832.6 | 17 |
| low | fine | 21.08 | 2031.6 | 2966.3 | 17 |
| high | fine | 41.74 | 2703.7 | 5421.3 | 18 |

All software timings exceeded the 33.3 ms and 16.7 ms targets in [#33](https://github.com/johnymontana/relate-rally/issues/33). Fine detail stays optional. It adds about 10 MiB of texture data to the standard view. Each run released all 38 materials and all 356 Low or 608 High geometries observed in the scene. Disposal events verify cleanup requests. They cannot measure physical GPU reclamation.

The 634-point drive reached the same splits at ticks 5,248 and 10,744 and finished at 16,277 in all six cases. The first comparison showed lines at the patch boundaries on the hillside even with no imagery. After stitching, the 1,024 m control no longer showed the grid. Reviewed approach views showed no obvious roof duplicates, photographic vehicles on the road or repeated cast shadows. These are spot checks. Test further coverage before drawing regional conclusions.
