# Local street observation review

Run `node scripts/street-review.mjs`. The demonstration rebuilds the pinned M70 from the offline road and terrain pack. It uses the [925 m camera](../tests/fixtures/turini.json) and Les Chamois, IGN building BATIMENT0000000328055978, with its Overture Places anchor. See the [provider credits](../public/geo/credits.html). The ochre tone is an invented test value. No street image was used to establish the hotel's actual appearance.

The proposed [ADR 0046](adr/ADR/0046.md) demonstration prints one proposal on the left, then approves it with the reason `facade-visible`. The final refresh removes one assertion. The independent 13.6 m height remains. Check a fixed driver view near 925 m using [the summit camera comparison](terrain-color.md) or scrub the same ascent. Changing travel direction changes the forward field of view. Nearby objects can still be hidden.

## Permissions before review

1. Keep permission records and the source outside the checkout, logs and web directory. Confirm contributor ownership, consent, date, allowed review, derivation, retention of the semantic claim, credit, expiry and a withdrawal channel for this specific item. Do not assume permission to redistribute an image, cache a feed, train a model or publish an observation.
2. Have the contributor remove tracks, EXIF, identifiers and unrelated surroundings. Require redaction of faces, plates and screens before inspection. Decline the item if there is any doubt. Use only the authorized local viewer. The tool never opens a picture or makes a network request.
3. [Panoramax discovery](https://docs.panoramax.fr/backend/api/api/) could later supply item metadata. Check the publishing instance, item terms, capture date and attribution individually before analysis. No provider, token or automated download is configured. [Mapillary terms](https://www.mapillary.com/terms) require a separate review. No coverage is needed to drive.
4. Record a stable facade tone only. Ignore construction, traffic, occlusion or an image of the wrong structure. The form cannot request a change to geometry, grip, visibility or route selection. Keep private inputs and any review output local. Delete them when permission is withdrawn. Recompute still-permitted observations from current forms before any future use.

## Local form

With all approvals in place, run `node scripts/street-review.mjs /private/form.json`. A form of at most 16 KiB describes one M70 view. The script checks the current UTC day. It reads no other contribution files. The fixed demonstration uses its own test date. The following values describe the format.

| Field | Meaning |
| --- | --- |
| `version`, `captured` | Positive integer up to 9999 and ISO calendar day. Give each changed item, permission or observation a new version. |
| `rights` | Set `license` to `local-permission`, `expires` to the first ineligible UTC day and `withdrawn` to false only for current permission. Require explicit true for `consent`, `redacted`, `review`, `derive` and `retainSemantic`. Declarations require manual verification. |
| `camera` | `location` is [longitude, latitude]. `heading` is clockwise degrees from true north in [0, 360). Horizontal `fov` spans 1–160°. Supply `errorM` from 0 to 20, `errorDeg` from 0 to 45 and `levelUncertain`. Only an explicit false allows acceptance. |
| `observation` | `facade` must be light, dark or ochre. Leave it absent if unsure. |
| `decision` | Omit on first pass. After inspection, copy proposal `version`, `capture`, `station`, `side`, `facade` and the public `landmark` as `target`. Supply `action` approve and `reason` facade-visible only if the target is identifiable. A reject action removes support. |

## Matching and withdrawal

The camera must lie within its error plus 2 m of a plausible directed visit. The landmark must be within 120 m and intersect the horizontal field of view including uncertainty. spatially-relate 0.4.0 projects in local east/north metres. Rally maps the edge fraction to driven 3D distance, rounds the reported station to metres and tests the signed side. A local adapter merges nearby projections only along similar headings pending [spatially-relate #46](https://github.com/johnymontana/spatially-relate/issues/46). Multiple visits, uncertain levels, a marginal bearing or uncertain side block approval. This is candidate screening. Vertical occlusion and visibility remain unverified.

The disposable graph uses `geo-import` for the public landmark and a single observation slot, both anchored at the public point. The private camera stays outside the database. `reconcile` replaces the managed FACADE_FROM assertion for that slot. The revision check prevents blind overwrites within a session. The next refresh with an expired, missing, rejected, withdrawn or unlicensed item drops only that support. The CLI rebuilds from the form on every run. It writes no database, pack, browser history or save. A copied report cannot retract itself. There is no path from the report to a distributed stage.

Run `node --test src/geo/street-review.test.js` to exercise repeated approaches, reverse side, unknown level, out-of-view, expiry and withdrawal. The tests inject private sentinel fields and a failing provider. They check the reviewer call count and inspect the sanitized result. Verify both distributions exclude the review module and test observations before extending this experiment.
