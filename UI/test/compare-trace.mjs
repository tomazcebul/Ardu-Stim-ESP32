// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { examples } from "../src/generated.ts";
import { scenarioPeriod, ticksPerMs, timeline } from "../src/preview.ts";
import { parseScenario } from "../src/scenario.ts";

const rows = readFileSync(0, "utf8").trimEnd().split(/\r?\n/);
assert.equal(rows[0], "scenario,clock_hz,ticks,levels");
let row = 1;
for (const name of ["36-1", "60-2"]) {
  const trace = timeline(parseScenario(examples[name]));
  for (let period = 0; period < trace.periods; period++) {
    const { levels, ticks } = scenarioPeriod(trace, period);
    for (const [slot, mask] of levels.entries()) {
      const duration = ticks[slot + 1] - ticks[slot];
      assert.equal(rows[row++], `examples/${name}.stim,${ticksPerMs * 1000},${duration},${mask}`,
        `${name}, period ${period + 1}, slot ${slot}`);
    }
  }
}
assert.equal(row, rows.length);
console.log(`${row - 1} preview slots match the firmware trace, including levels and timer ticks.`);
