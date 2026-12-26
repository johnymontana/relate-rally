# Fitting the driving profile to Turini terrain

Choose **Try M70 ascent**, turn on **Fit Turini elevation**, then generate. This changes the driving line vertically, which can change handling and the eligible time trial. It starts off. Summit detail and roadside imagery are independent. When comparing alternatives, the fitter measures each finalist before selection. Cards show the fitted distance, climb and bends where available. The original planning scores and order stay visible. The player chooses the road.

[Proposed ADR 0042](adr/ADR/0042.md) keeps the existing planner and the horizontal line. The fitter subdivides existing sample edges around bends and changes of slope, preserving each original horizontal vertex and remapping each visit anchor. The geographic view, road and race all consume the final measured samples. Saving freezes them in forward order. Reversing swaps ascent and descent without resampling.

## Ground and gaps

The supported source is the [bundled IGN LiDAR HD MNT](../src/geo/README.md#turini). Keep the original CRS84 pixel corners, transform to local east/north metres and scale stored units by 0.05 m. A worker uses spatially-relate 0.4.0 raster bilinear sampling. Only fine blocks intersecting the interpolation kernel travel to the worker. Fine spacing is about 1 m and the existing background grid is 10 m. Native survey resolution, absolute vertical datum and vertical uncertainty are unknown. A shared internal grid identifier only establishes that two heights came from the same grid. Known native resolution is shown separately when supplied.

- Bound each option to 6,800 samples and 400 fine blocks (1.28 MB of 40 × 40 uint16 values). Cap the raster operation at 2 million cells and 16 MiB. Give each worker eight seconds. A failed worker or missing fine grid leaves the standard route. Cancellation discards unfinished work.
- Reject incompatible models, units, control frames and unsupported heights. Outside confirmed controls, discard fine heights more than 1.5 m from the standard line. Never use canopy heights as the road.
- Interpolate only between supported endpoints up to 8 m apart. Leave longer and open gaps on the standard profile within 0.12 m for grade continuity. Fade corrections over 20 m next to gaps. Smooth by horizontal distance, then constrain successive rise to 22% of run. Infeasible constraints cancel the fit.
- Confirmed approach controls can anchor a deck or tunnel independently of ground. Synthetic tests use the same vertical frame and require both endpoints. The current game has no reviewed portal or bridge control file. Real structures and their rendering remain [#17](https://github.com/johnymontana/relate-rally/issues/17).

## M70 comparison

Run `node scripts/profile-benchmark.mjs /path/to/bdturini` with the [pinned IGN road input](m70.md#refreshing-the-extract). The script uses spatially-relate to project unique XYZ road vertices from the [supported records](source-matching.md) within 3 m of the line. It omits competing positions more than 10 m apart along the course. The same 106 positions are compared against both lines. No control height enters the fit. These are map-to-map discrepancies. Without vertical datum verification or a field survey, they cannot establish absolute accuracy.

| Quantity | Standard | Fitted |
| --- | ---: | ---: |
| Driving samples | 634 | 880 |
| Driven distance | 1,691.055 m | 1,691.108 m |
| Ascent / descent | 142.95 / 1.30 m | 143.52 / 1.88 m |
| Turns | 21 | 21 |
| Peak absolute grade | 22.30% | 21.97% |
| Largest adjacent grade change | 7.57 pp | 7.07 pp |
| Mean absolute height difference | 1.004 m | 1.010 m |
| 95th percentile difference | 1.564 m | 1.564 m |
| Maximum difference | 2.260 m | 2.205 m |

In one Node 24 Linux run the extra work took 44 ms on first use and 17 ms warm, excluding browser startup, worker setup and network. It used 49 fine blocks and a reported raster cache peak of 1,015,808 bytes. Of 880 samples, 845 used fine ground, seven used bounded interpolation and 28 relied on the standard line. The mean discrepancy increased slightly even as peak discrepancy and grade discontinuity improved. Keep this optional pending further controls.

The [automated tests](../src/geo/profile-fit.test.js) check 1 mm control tolerance on the synthetic ridge and controlled spans, no horizontal drift on a folded return, bounded gaps, failed sources, cancellation, the original M70 and exact forward/reverse sample identity. The [browser checks](../scripts/fit.mjs) cover comparison, reversal and reloading a frozen descent.

[Proposed ADR 0043](adr/ADR/0043.md) adds a final [reviewed crossing pass](crossings.md) for new Moulinet selections with or without fine fitting. The controlled heights take precedence over bare ground on the deck and inside the tunnel.
