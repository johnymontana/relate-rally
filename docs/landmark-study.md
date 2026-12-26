# Les Chamois camera experiment

**Decision — defer replacement.** The repository has a footprint, reviewed height and terrain. It lacks a rights-cleared calibrated multiview capture, independent survey controls and held-out recognition evidence. Keep the existing procedural lodge on both approaches. The new experiment ships zero game assets.

## Reproduce the test

Run `node scripts/street-review.mjs` to reproduce the [local approach check](street-review.md). Then run `node scripts/landmark-study.mjs` and `node --test src/geo/triangulation.test.js`. All three commands run locally with installed dependencies.

The [source building](../src/geo/m70.json) has IGN ID BATIMENT0000000328055978. Use its first two vertices and the 13.6 m height as synthetic truth. In an east, up, south frame relative to the place anchor, project the corners into two generated pinhole cameras at (−14, 2, 36) and (8, 2, 36) m looking toward (0, 6, 0). Each frame is 1,920 × 1,080 with a 1,300 px focal length. Round and perturb picks by up to another quarter pixel. Minimize squared perpendicular distance to the calibrated rays. Hold out the camera at (0, 2, 36).

| Check | Result | Decision |
| --- | --- | --- |
| Synthetic dimensions | 14.328 × 13.600 m reconstructed as 14.342 × 13.596 m | Combined error under 0.15 m |
| Worst corner and worst fitting residual | 0.019 m and 0.401 px | Below 0.10 m and 2 px |
| Worst held-out projection | 0.359 px | Below 2 px |
| Smallest angle across the four control pairs | 29.12° | Above 5° |
| IGN ground at the four corners | 1,604.35 to 1,607.30 m | Verify the plinth and entrances independently before placing any mesh |
| Survey alignment, recognition, real occlusion, model transfer, GPU memory and frame-time difference | Unmeasured | Hold |

Synthetic scale comes from the known metric camera positions. The flat-base wall is a numerical fixture. The nearly 3 m terrain spread alone makes it unsafe to infer the foundation from these images. The tests reject an unscaled camera, one view, a short or nearly collinear baseline, intersections behind the lens and inconsistent observations. An ideal camera test recovers independently specified 4 × 2 m controls within 1 cm. No image-derived dimension or color is asserted in a player course.

## Requirements for a real trial

- [ ] Confirm per-image permission for analysis, reconstruction, editing, storage, attribution and redistribution of the derivative. Record expiry, withdrawal route and responsible reviewer privately. Apply the [redaction protocol](street-review.md#permissions-before-review). Remove transient objects and exclude unapproved frames.
- [ ] Safely capture overlapping oblique views from permitted positions. Reserve a separate approach and a lateral pass for evaluation. Record lens parameters, distortion, metric camera poses and their uncertainty. Undistort and rectify to centered principal point, square pixels and zero roll before using this solver.
- [ ] Independently measure wall corners, at least two nonparallel lengths and the grade at entrances. Keep separate check points outside the fit. Verify frame, datum and building key against IGN. Compare manual and automated correspondences and flag occlusion. Review engineering tolerances before accepting any result.
- [ ] Prepare simplified, world-anchored meshes for Low and High with baked material colors. Match one physical footprint in each direction under [proposed ADR 0029](adr/ADR/0029.md). Do not duplicate the sign or alter the collision proxy. Reject a stale license, ambiguous key, unavailable media, failed review or budget overrun. The [selection test](../src/geo/triangulation.test.js) models these rules in isolation.
- [ ] Compare held-out imagery and both drive directions to the procedural baseline. Check parallax over a lateral pass, silhouette, incorrect details per view and blinded familiar-driver recognition. Repeat the [frame and memory measurements](terrain-color.md#reproduction-and-cost) on target hardware. Exercise withdrawal, offline reload, record identity and identical collision replays. Decide whether to deploy, simplify or keep the procedural lodge.

[Proposed ADR 0047](adr/ADR/0047.md) confines the study to offline tooling. Track outstanding field work in [Rally #23](https://github.com/johnymontana/relate-rally/issues/23).
