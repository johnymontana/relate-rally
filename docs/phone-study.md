# Physical phone driving study

Use this local trial to evaluate the [driving defaults in proposed ADR 0057](adr/ADR/0057.md). The kit supplies assignments and a blank sheet. Browser emulation cannot establish grip comfort, sensor reliability, thermal behaviour or touch latency.

## Prepare the trial

Use Node 22.12+ from the project root. Keep observations outside the repository. Generate a fresh file once, then run the summary whenever needed.

```sh
node scripts/phone-study.mjs template > ../phone-trial.csv
node scripts/phone-study.mjs summary ../phone-trial.csv
node --test tests/phone-study.test.js
```

Recruit 12 willing drivers, including left-handed players. Assign one person to each slot. Use the same compact iPhone with Safari for four slots, the same midrange Android with Chrome for four and a high-refresh phone for four. Each phone has two newcomers and two experienced rally players. Within each class, both experience groups and both builds get both starting orders. Balance mirrored grip across orders. Keep only the anonymous slot code. Obtain consent for measuring finger movement and delete footage once scored.

Use the same candidate revision for both conditions. Run the assigned web build or standalone HTML through a secure local origin on device. Before measuring, check cold start, saved stages after reload, offline stage play, a mixed-surface route and returning to classic handling with the original best time. Use a disposable profile. Confirm prior data remains intact after switching. Stop if any check fails.

- **Baseline** has Precision touch, Revised handling, Early calls and Tyre feedback off.
- **Opt-in** is the original CSV label for the current default, with all four on. Keep that label for compatibility. Check the switches before each period because the game remembers saved choices. Repeat with one setting changed at a time before attributing a difference to a single feature.
- Use Sport, thumb steering, split pedals and Chase in landscape. Match car, layout, display settings and audio. Keep optional voice, coaching and shift gestures off during the comparison. Allow one equal-length practice run per condition. Restore the same starting temperature and rest between periods.

## Collect three matched attempts in each period

Each CSV row covers the same short tasks. Restart the stage before each task. Use numeric cells, decimal points and no thousands separators. Keep the first seven assignment fields unchanged. Leave missing values blank. Never substitute a zero for an unobserved result.

1. On Malmö Harbour in #07 Works, drive right 6 into left 2. Count unintended pedal switches confirmed by the driver. Film five separate pedal touches and the HUD in one shot at 240 fps or faster. For each, enter milliseconds from first finger contact to the first visible pedal response, using frame count times 1,000 divided by recording fps.
2. At Col de Turini in #07, take left 4 into right 2 around 705–753 m. Use an agreed reference line and identical camera. Estimate absolute lateral error in metres at turn-in from replay footage against a calibrated road-width reference. Count unintended steering corrections separately from deliberate opposite lock.
3. On Pikes Peak in #46 Arctic, use the same snow-to-ice approach to right 5 into left 1 around 11,157–11,352 m. Record 1 if both calls were identified correctly before braking, otherwise 0. Use the same approach speed in both conditions.
4. Rotate while steering and braking. Separately interrupt an active tilt stream where available. Count latched commands after pause and measure unintended travel in metres while paused. Check re-grip, safe areas, muted sound, denied motion permission, no vibration and reduced camera motion. Record an interruption failure even if a subsequent retry works.
5. After attempt three only, drive a ten-minute stint over the same section with the same restarts. Use a device profiler to collect the 95th percentile frame interval in milliseconds. Enter 1 for a thermal warning or 0 for none. Ask the driver to rate thumb fatigue from 0 to 10. Leave the final three columns empty for other attempts.

## Review the evidence

A missing row or measurement leaves the comparison incomplete. The original summary labels `keep optional` and `review for rollout` describe the study recommendation only. The tool cannot change game settings. Duplicate slots, malformed values and mismatched assignments are rejected. A complete sheet reports each device separately, including median latency, nearest-rank p95 across 60 touches per condition, median line error and correction totals.

Check for at least 50% fewer pedal mistakes where the baseline is positive, otherwise zero. Require no worse median line error, at least 90% call recognition, zero stuck commands or paused travel and p95 latency below 80 ms. Apply the same ceiling on faster displays. Investigate any increase in median stint frame p95, thermal warnings or median fatigue. These are proposed screening thresholds. Inspect individual outliers, order effects and separate build results before deciding. A passing summary requests human review and never enables any setting.

Keep [ADR 0017](adr/ADR/0017.md) in view when testing simultaneous gestures and [ADR 0018](adr/ADR/0018.md) when checking driver overrides. Both are proposed design records for implemented behaviour.
