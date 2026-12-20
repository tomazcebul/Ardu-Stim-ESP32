// SPDX-License-Identifier: GPL-3.0-or-later
import { wheels } from "./generated.ts";
import { inRange } from "./settings.ts";

export type Wheel = typeof wheels[number];
export const actions = {
  NONE: "No action", DROP: "Drop signal", MISS: "Missing pulse", EXTRA: "Extra pulse", MARK: "Mark slot",
};
export type Action = keyof typeof actions;
export interface Step {
  periods: number;
  rpm: number;
  cam1: number;
  cam2: number;
  action: Action;
  arg: number;
}
export interface Scenario {
  wheel: number;
  start: number;
  steps: Step[];
}

export function isAction(name: string): name is Action {
  return Object.hasOwn(actions, name);
}

export function hold(rpm: number): Step {
  return { periods: 1, rpm, cam1: 0, cam2: 0, action: "NONE", arg: 0 };
}

// Exclusive end of the affected crank pulse. Faults cannot cross the period boundary.
export function pulseEnd({ states }: Wheel, action: Action, slot: number) {
  const n = states.length;
  const high = (i: number) => states[(i + n) % n]! & 1;
  if (action === "MISS") {
    if (high(slot - 1) || !high(slot)) return -1;
    let end = slot + 1;
    while (end < n && high(end)) end++;
    return end === n && high(0) ? -1 : end;
  }
  if (action === "EXTRA" && (high(slot - 1) || high(slot) || high(slot + 1))) return -1;
  return slot + 1;
}

export function stepError(wheel: Wheel, step: Step) {
  const { periods, rpm, cam1, cam2, action, arg } = step;
  const max = wheel.states.length - 1;
  if (!inRange(periods, 1, 65535)) return "Use 1 to 65,535 whole periods.";
  if (!inRange(rpm, 10, 10000)) return "End speed must be 10 to 10,000 RPM.";
  if (!inRange(cam1, -max, max) || !inRange(cam2, -max, max)) {
    return `Cam shifts must be whole slots from -${max} to ${max}.`;
  }
  if (action === "NONE") return;
  if (action === "DROP") return inRange(arg, 1, 7) ? undefined : "Choose at least one signal.";
  if (!inRange(arg, 0, max)) return `Choose a slot from 0 to ${max}.`;
  if (pulseEnd(wheel, action, arg) < 0) {
    return action === "MISS" ? "Choose a crank rise that does not wrap." : "Choose an isolated gap in the crank signal.";
  }
}

export function scenarioError(plan: Scenario) {
  const wheel = wheels[plan.wheel];
  if (!wheel) return "Unknown wheel ID.";
  if (!inRange(plan.start, 10, 10000)) return "Start speed must be 10 to 10,000 RPM.";
  if (!inRange(plan.steps.length, 1, 32)) return "A scenario needs 1 to 32 steps.";
  for (const [index, step] of plan.steps.entries()) {
    const error = stepError(wheel, step);
    if (error) return `Step ${index + 1}: ${error}`;
  }
}

export function commands(plan: Scenario) {
  const error = scenarioError(plan);
  if (error) throw Error(error);
  return [`!BEGIN ${plan.wheel} ${plan.start}`, ...plan.steps.map(step => {
    const { periods, rpm, cam1, cam2, action, arg } = step;
    const fault = action === "NONE" ? "" : ` ${action} ${arg}`;
    return `!STEP ${periods} ${rpm} ${cam1} ${cam2}${fault}`;
  })];
}

export function parseScenario(text: string): Scenario {
  let plan: Scenario | undefined;
  for (const [index, raw] of text.split(/\r\n?|\n/).entries()) {
    const line = raw.split("#", 1)[0]!.trim();
    if (!line) continue;
    const invalid = (reason: string) => Error(`Line ${index + 1}: ${reason}`);
    if (line.length > 95 || /[^\x20-\x7e]/.test(line)) throw invalid("Use up to 95 printable ASCII characters.");
    const parts = line.split(/ +/);
    const number = (i: number) => {
      if (!/^[+-]?\d+$/.test(parts[i]!)) throw invalid("Expected a decimal integer.");
      return Number(parts[i]);
    };
    if (!plan) {
      if (parts[0] !== "!BEGIN" || parts.length !== 3) throw invalid("Expected !BEGIN wheel startRPM.");
      plan = { wheel: number(1), start: number(2), steps: [] };
    } else {
      if (parts[0] !== "!STEP" || (parts.length !== 5 && parts.length !== 7)) {
        throw invalid("Expected !STEP periods endRPM cam1 cam2 [action argument].");
      }
      const action = parts[5] ?? "NONE";
      if (!isAction(action) || parts[5] === "NONE") throw invalid("Unknown action.");
      plan.steps.push({
        periods: number(1), rpm: number(2), cam1: number(3), cam2: number(4),
        action, arg: parts.length === 7 ? number(6) : 0,
      });
    }
  }
  if (!plan) throw Error("No scenario found. Start with !BEGIN.");
  const error = scenarioError(plan);
  if (error) throw Error(error);
  return plan;
}
