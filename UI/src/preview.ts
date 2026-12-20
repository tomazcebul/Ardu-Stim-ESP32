// SPDX-License-Identifier: GPL-3.0-or-later
import { compression, wheels } from "./generated.ts";
import { pulseEnd, type Scenario, type Step, type Wheel } from "./scenario.ts";
import type { Settings } from "./settings.ts";

export const ticksPerMs = 10000;
type Clock = { ticks: number; remainder: number; rpm: number };
const startClock = (): Clock => ({ ticks: 0, remainder: 0, rpm: 0 });

// Same fractional carry as Generator::next. Split the product so even a
// 65,535-period hold stays within Number's exact integer range.
function advance(clock: Clock, wheel: Wheel, rpm: number, slots: number) {
  if (clock.rpm && clock.rpm !== rpm) {
    clock.remainder = Math.round(clock.remainder * rpm / clock.rpm);
  }
  clock.rpm = rpm;
  const numerator = ticksPerMs * 1000 * (wheel.degrees / 6);
  const rate = rpm * wheel.states.length;
  const fraction = (numerator % rate) * slots + clock.remainder;
  clock.ticks += Math.floor(numerator / rate) * slots + Math.floor(fraction / rate);
  clock.remainder = fraction % rate;
}

export interface Period {
  wheel: Wheel;
  levels: number[];
  speeds: number[];
  ticks: number[];
}

function sample(wheel: Wheel, clock: Clock, speeds: number[], levels: number[]): Period {
  const origin = clock.ticks;
  const ticks = [0];
  for (const rpm of speeds) {
    if (rpm) advance(clock, wheel, rpm, 1);
    ticks.push(clock.ticks - origin);
  }
  return { wheel, levels, speeds, ticks };
}

export function liveSpeed(cfg: Settings, elapsedMs: number, adc: number) {
  if (cfg.mode === "fixed") return cfg.fixed;
  if (cfg.mode === "pot") return Math.min(9000, 16 * adc);
  const span = cfg.high - cfg.low;
  const position = Math.floor(elapsedMs * 1000 / cfg.interval) % (2 * span);
  return cfg.high - Math.abs(position - span);
}

export function livePeriod(cfg: Settings, rpm: number): Period {
  const wheel = wheels[cfg.wheel]!;
  const speeds = wheel.states.map((_, i) => {
    if (!rpm || !cfg.compression || rpm > cfg.limit) return rpm;
    const angle = (Math.floor(i * wheel.degrees / wheel.states.length) + cfg.offset) % 360;
    const span = cfg.type === 4 ? 120 : cfg.type === 5 ? 90 : 180;
    const index = cfg.type === 1 ? Math.floor(angle / 2) : angle % span;
    let loss = compression[span][index]!;
    if (cfg.dynamic) loss = Math.floor(loss * rpm / cfg.limit);
    return loss < rpm ? rpm - loss : rpm;
  });
  const levels = wheel.states.map((mask, i) => rpm ? mask | (i ? 0 : 8) : 0);
  return sample(wheel, startClock(), speeds, levels);
}

interface Segment {
  step: Step;
  first: number;
  start: number;
  clock: Clock;
}

// A ramp changes by integer RPM. Skip whole runs at the same speed instead
// of allocating every slot just to seek to a later period.
function skip(clock: Clock, wheel: Wheel, { step, start }: Segment, periods: number) {
  const n = wheel.states.length;
  const delta = step.rpm - start;
  const intervals = step.periods * n - 1;
  const limit = periods * n;
  let i = 0;
  while (i < limit) {
    const change = Math.trunc(delta * i / intervals);
    const next = delta ? Math.ceil((Math.abs(change) + 1) * intervals / Math.abs(delta)) : limit;
    const end = Math.min(next, limit);
    advance(clock, wheel, start + change, end - i);
    i = end;
  }
}

export function timeline(plan: Scenario) {
  const wheel = wheels[plan.wheel]!;
  const clock = startClock();
  let periods = 0;
  let start = plan.start;
  const segments = plan.steps.map(step => {
    const segment = { step, first: periods, start, clock: { ...clock } };
    skip(clock, wheel, segment, step.periods);
    periods += step.periods;
    start = step.rpm;
    return segment;
  });
  return { wheel, periods, segments, ticks: clock.ticks };
}

export type Timeline = ReturnType<typeof timeline>;

export function scenarioPeriod({ segments, wheel }: Timeline, index: number): Period {
  const segment = segments.find(({ first, step }) => index >= first && index < first + step.periods);
  if (!segment) throw Error("Period is outside the scenario.");
  const { start, step, first } = segment;
  const { states } = wheel;
  const n = states.length;
  const clock = { ...segment.clock };
  skip(clock, wheel, segment, index - first);
  const offset = (index - first) * n;
  const speeds = states.map((_, i) =>
    start + Math.trunc((step.rpm - start) * (offset + i) / (step.periods * n - 1)));
  const { action, arg, cam1, cam2 } = step;
  const end = pulseEnd(wheel, action, arg);
  const levels = states.map((mask, i) => {
    let out = (mask & 1) | (states[(i + cam1 + n) % n]! & 2) |
      (states[(i + cam2 + n) % n]! & 4) | (i ? 0 : 8);
    if (action === "DROP") return (out & ~arg) | 16;
    if (action !== "NONE" && i >= arg && i < end) {
      out |= 16;
      if (action === "MISS") out &= ~1;
      if (action === "EXTRA") out |= 1;
    }
    return out;
  });
  return sample(wheel, clock, speeds, levels);
}
