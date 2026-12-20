// SPDX-License-Identifier: GPL-3.0-or-later
import * as Switch from "@radix-ui/react-switch";
import { ChevronDown, Pause, Play } from "lucide-react";
import type { ComponentProps } from "react";
import { wheels } from "./generated.ts";

const formatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
export const format = (n: number) => formatter.format(n);

export const pins = {
  ESP32: [18, 19, 21, 22, 23, 34],
  "ESP32-S3": [4, 6, 7, 8, 9, 1],
};
export type Target = keyof typeof pins;

export function Select(props: ComponentProps<"select">) {
  return <span className="select">
    <select {...props} />
    <ChevronDown size={15} aria-hidden />
  </span>;
}

export function Pattern({ id, change }: { id: number; change: (id: number) => void }) {
  return <label className="field">
    Trigger pattern
    <Select value={id} title={wheels[id]!.name} onChange={e => change(Number(e.target.value))}>
      {wheels.map(({ name }, i) => <option key={i} value={i}>{name}</option>)}
    </Select>
  </label>;
}

interface NumericProps {
  label: string;
  value: number;
  min: number;
  max: number;
  change: (next: number) => void;
}

export function Numeric({ label, value, min, max, change }: NumericProps) {
  return <label className="field">
    {label}
    <input type="number" value={Number.isFinite(value) ? value : ""} min={min} max={max}
      required onChange={e => change(e.target.valueAsNumber)} />
  </label>;
}

export function Toggle({ label, checked, change }: { label: string; checked: boolean; change: (v: boolean) => void }) {
  return <label className="toggle flex items-center gap-3">
    <Switch.Root className="switch" checked={checked} onCheckedChange={change} aria-label={label}>
      <Switch.Thumb />
    </Switch.Root>
    {label}
  </label>;
}

export function Playback({ playing, toggle, disabled }: { playing: boolean; toggle: () => void; disabled: boolean }) {
  const Icon = playing ? Pause : Play;
  return <button className="button primary" disabled={disabled} onClick={toggle}>
    <Icon size={15} fill="currentColor" aria-hidden />{playing ? "Pause preview" : "Play preview"}
  </button>;
}
