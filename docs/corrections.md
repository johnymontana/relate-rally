# Local course corrections

Open a mapped preview or inspect a saved course. Expand **Local corrections** below the section inspector. This requires a calibrated route with visits. Older and fictional courses remain playable.

## Try the M70

1. Generate the M70 approach. Set **From** to 920 m and **To** to 960 m. Alternatively scrub the inspector or tap the map and choose **Use cursor** under either endpoint.
2. Select **Surface**, **gravel** and **This visit only**. Preview the correction. Scrub to 919, 940 and 961 m. The middle now has gravel grip and rendering. Original evidence remains in the copy. Check the interval on the return trip.
3. Undo, redo or reset the draft. The most recent value wins for each field. A correction must span at least one metre. There is space for 32 operations. **All passes on this road** follows the intersection with every other visit to the same physical OSM span.
4. Try a width from 2.4 to 12 m. The road profile uses symmetric edges with the usual transitions. Surface and width can change handling and the eligible time trial. Preview before saving a new copy.
5. For scenery, hide a building or shift a simple outline up to 10 m east and north in total, relative to the original position. Negative values move west or south. Multi-part buildings and courtyards support hiding only. Try Les Chamois 4 m north. A placement conflict or an unavailable footprint calculation leaves the preview unchanged.

## Compare with a newer map

Save the edited copy. Prepare another draft using the desired source version, then choose the saved copy under **Use corrections from** and compare. The dialog shows source labels, corrections being replaced and old and new ranges. Cancel to keep the draft as it is. Confirm to preview the replacement and inspect it before saving. The comparison uses data already on the device. It never downloads a release or overwrites the original course.

- Each source interval needs one complete matching visit. Overlapping return visits, missing ways, ambiguous splits, gaps, changed building outlines and inconsistent order require manual review. Keep both drafts and use the inspector to recreate the change deliberately.
- A stable way ID alone is insufficient. Compare positions at both ends and at intermediate points up to 10 m apart. Hold displacement over 3 m. **Protect range on refresh** also requires the same forward traversal direction and source surface with at most 0.5 m length difference and 0.5 m displacement. This lock checks an existing range during comparison. Use route pins to constrain a new search.
- When inspecting a saved course, **Copy best if driving inputs match** opts into copying the personal best. The original and copy have independent histories. Different physics, direction, expired source record or a missing best leave the copy without a time. Coaching history stays separate.

## Implementation and limits

[Proposed ADR 0049](adr/ADR/0049.md) builds on [directed references](adr/ADR/0025.md) and [revision identity](adr/ADR/0026.md). The baseline keeps original source and graph rows. Edits are stored separately in forward order and reapplied on undo or refresh. Building moves and section cuts rerun the spatially-relate 0.5.0 `/local` footprint join over the saved candidate set without opening a graph. No new buildings outside that set are discovered. Changes to an occluder invalidate sight windows conservatively. Reset restores baseline evidence.

Spatially-relate 0.5.0 [`planEdits`](https://github.com/johnymontana/spatially-relate/issues/216) measures a source fraction along a planar line. Rally uses the saved calibration between source fractions and driven distances on the smoothed 3D road. Refresh keeps those checks local and samples at least one interior position even on spans of 10 m or less. [Upstream #252](https://github.com/johnymontana/spatially-relate/issues/252) requests checks at vertex positions. A changed ID or uncertain branch stops the whole transfer. These checks do not establish survey accuracy.
