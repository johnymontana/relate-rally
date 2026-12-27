# Six-stage driving baseline

These Sport runs use Works on asphalt and Arctic on Pikes Peak. They pin the
game at e8a16d4. Each row of inputs contains steering, throttle and brake in
thousandths. Apply each row for six ticks, starting at tick one. The 20 Hz
test driver in scripts/driver.js generated them using the quantised commands
as feedback. Gate times include penalties and use units of 1/120 s. The off
count is in ticks. Camp d’Argent and Route de Moulinet include barrier contact.

Run `node --test tests/stage-replay.test.js` to compare every tick at three
display rates. Export diagnostic CSV with
`node scripts/stage-replay.mjs --trace malmo --fps=30`. Add `--stall` for an
initial 400 ms stall. Use any fixture basename as the stage. Run the script
without arguments to record fresh runs in memory and print their summaries.
The production bundle never imports this harness or the input fixtures.
The clock follows [ADR 0008](../../../docs/adr/ADR/0008.md) and the input
timeline follows [ADR 0017](../../../docs/adr/ADR/0017.md).
