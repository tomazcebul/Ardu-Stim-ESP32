// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { examples, wheels } from "../src/generated.ts";
import { livePeriod, liveSpeed, scenarioPeriod, timeline } from "../src/preview.ts";
import { commands, parseScenario, pulseEnd } from "../src/scenario.ts";
import { previewSettings } from "../src/settings.ts";

test("examples round-trip with comments removed, period counts and timer durations intact", () => {
  for (const [name, periods, ticks] of [["36-1", 143, 64426481], ["60-2", 25, 10000000]]) {
    const input = parseScenario(examples[name]);
    assert.deepEqual(parseScenario(commands(input).join("\r\n")), input);
    const trace = timeline(input);
    assert.equal(trace.periods, periods);
    assert.equal(trace.ticks, ticks);
  }
});

test("preview isolates dropped, missing and inserted pulses and shifts the two cams independently", () => {
  const trace = timeline(parseScenario(examples["60-2"]));
  assert.ok(scenarioPeriod(trace, 10).levels.every(mask => (mask & 17) === 16));
  assert.equal(scenarioPeriod(trace, 15).levels[16], 16);
  assert.equal(scenarioPeriod(trace, 16).levels[117], 17);
  assert.equal(scenarioPeriod(trace, 17).levels.findIndex(mask => mask & 2), 193);
  const dual = timeline(parseScenario("!BEGIN 60 2000\n!STEP 1 2000 2 -3"));
  const { levels } = scenarioPeriod(dual, 0);
  assert.equal(levels.findIndex(mask => mask & 2), 28);
  assert.equal(levels.findIndex(mask => mask & 4), 33);
});

test("invalid actions, out-of-range inputs and injected commands cannot be loaded", () => {
  const head = "!BEGIN 28 1000\n";
  for (const step of ["0 1000 0 0", "65536 1000 0 0", "1 1e3 0 0", "1 1000 -144 0",
    "1 1000 0 0 DROP 8", "1 1000 0 0 MISS 1", "1 1000 0 0 EXTRA 1", "1 1000 0 0 MARK 144",
    "1 1000 0 0\n!RUN", "1 1000 0 0 !LIVE 0", "1 1000 0 0 DROP 1".padStart(96)]) {
    assert.throws(() => parseScenario(`${head}!STEP ${step}`), /Step 1:|Line [23]:/);
  }
  assert.throws(() => parseScenario(head + "!STEP 1 1200 0 0\n".repeat(33)), /32 steps/);
  assert.equal(pulseEnd({ states: [1, 0, 0, 1] }, "MISS", 3), -1);
  assert.equal(pulseEnd({ states: [0, 1, 1, 0] }, "MISS", 1), 3);
});

test("largest legal scenario supports random access to its very last slot", () => {
  const plan = parseScenario("!BEGIN 43 10\n" + "!STEP 65535 10 0 0\n".repeat(32));
  const trace = timeline(plan);
  assert.equal(trace.ticks, 32 * 65535 * 120000000);
  assert.equal(scenarioPeriod(trace, trace.periods - 1).ticks.at(-1), 120000000);
});

test("all live tables, ADC cap, triangular sweep, zero speed and compression", () => {
  for (const [wheel, { states, degrees }] of wheels.entries()) {
    const p = livePeriod({ ...previewSettings, wheel }, 3000);
    assert.equal(p.ticks.at(-1), degrees === 720 ? 400000 : 200000);
    assert.deepEqual(p.levels, states.map((v, i) => i ? v : v | 8));
  }
  const sweep = { ...previewSettings, mode: "sweep", low: 100, high: 103, interval: 200 };
  assert.deepEqual([0, 0.2, 0.6, 1, 1.2].map(ms => liveSpeed(sweep, ms, 0)), [100, 101, 103, 101, 100]);
  assert.equal(liveSpeed({ ...sweep, mode: "pot" }, 0, 1023), 9000);
  const cfg = { ...previewSettings, wheel: 0, compression: true };
  assert.deepEqual(livePeriod(cfg, 0).levels, [0, 0, 0, 0]);
  assert.deepEqual(livePeriod(cfg, 200).speeds, [200, 100, 200, 100]);
  assert.equal(livePeriod({ ...cfg, dynamic: true, offset: 90 }, 200).speeds[0], 150);
  assert.equal(livePeriod(cfg, 401).speeds[1], 401);
});
