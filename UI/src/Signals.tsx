// SPDX-License-Identifier: GPL-3.0-or-later
import { useMemo, useState, type KeyboardEvent } from "react";
import { Activity, ChevronLeft, ChevronRight, Cog, Cpu, Crosshair, Minus, Plus } from "lucide-react";
import { format, Pattern, pins, Select, type Target } from "./controls.tsx";
import { wheels } from "./generated.ts";
import { ticksPerMs, type Period } from "./preview.ts";

const channels = ["Crank", "Cam 1", "Cam 2", "SYNC", "MARK"];

interface Cursor {
  slot: number;
  select: (slot: number) => void;
}

function keyStep(e: KeyboardEvent, count: number, { slot, select }: Cursor) {
  const keys: Record<string, number> = {
    ArrowLeft: slot - 1, ArrowRight: slot + 1, ArrowUp: slot + 1, ArrowDown: slot - 1,
    PageUp: slot + 10, PageDown: slot - 10, Home: 0, End: count - 1,
  };
  const next = keys[e.key];
  if (next === undefined) return;
  e.preventDefault();
  select(Math.max(0, Math.min(count - 1, next)));
}

// In SVG pathLength units, each dash and gap spans its exact number of slots.
function ring(states: number[], bit: number) {
  const runs = [0];
  for (const mask of states) {
    if (Boolean(mask & bit) !== (runs.length % 2 === 1)) runs.push(0);
    runs[runs.length - 1]!++;
  }
  if (runs.length % 2) runs.push(0);
  return runs.join(" ");
}

function Dial({ id, ...cursor }: Cursor & { id: number }) {
  const { degrees, states } = wheels[id]!;
  const count = states.length;
  const drawing = useMemo(() => <>
    {Array.from({ length: 72 }, (_, i) =>
      <line key={i} y1={-122} y2={i % 3 ? -126 : -131} transform={`rotate(${i * 5})`}
        stroke={i % 3 ? "var(--cp-border)" : "var(--cp-border-strong)"} strokeWidth={i % 3 ? 1 : 1.5} />)}
    {[0, 1, 2, 3].map((k, i) =>
      <text key={k} x={[0, 146, 0, -146][i]} y={[-142, 4, 151, 4][i]}>{k * degrees / 4}°</text>)}
    <circle r="93" stroke="var(--cp-text)" strokeWidth="9" fill="none" />
    <circle r="106" pathLength={count} strokeDasharray={ring(states, 1)} transform="rotate(-90)"
      stroke="var(--cp-text)" strokeWidth="18" fill="none" />
    {[2, 4].map((bit, i) => <g key={bit} transform="rotate(-90)">
      <circle r={78 - 11 * i} stroke="var(--cp-border)" strokeWidth="1" fill="none" />
      <circle r={78 - 11 * i} stroke="var(--cp-accent)" strokeWidth="8" fill="none"
        pathLength={count} strokeDasharray={ring(states, bit)} />
    </g>)}
    <text className="dial-value" y="3">{count}</text>
    <text className="dial-unit" y="25">SLOTS</text>
  </>, [count, degrees, states]);
  return <svg className="dial" viewBox="-164 -158 328 316" role="slider" tabIndex={0}
    aria-label="Wheel slot" aria-valuemin={0} aria-valuemax={count - 1} aria-valuenow={cursor.slot}
    onKeyDown={e => keyStep(e, count, cursor)} onPointerDown={e => {
      const box = e.currentTarget.getBoundingClientRect();
      const angle = Math.atan2(e.clientX - box.left - box.width / 2, box.top + box.height / 2 - e.clientY);
      cursor.select(Math.floor(((angle / (2 * Math.PI) + 1) % 1) * count));
    }}>
    {drawing}
    <g transform={`rotate(${360 * cursor.slot / count})`} stroke="var(--cp-accent)" fill="var(--cp-accent)">
      <line y1="-55" y2="-122" strokeWidth="2.5" />
      <circle cy="-57" r="3" />
      <path d="M-6 -131H6L0 -120Z" />
    </g>
  </svg>;
}

interface WheelProps extends Cursor {
  id: number;
  change: (id: number) => void;
  period: Period | undefined;
}

export function WheelCard({ change, period, ...dial }: WheelProps) {
  const { states, degrees } = wheels[dial.id]!;
  const rises = states.filter((mask, i) => (mask & 1) && !(states.at(i - 1)! & 1)).length;
  const ticks = period?.ticks.at(-1);
  return <section className="panel wheel">
    <div className="panel-top">
      <h2><Cog />Trigger wheel</h2>
      <span className="tag mono">ID {String(dial.id).padStart(2, "0")}</span>
    </div>
    <div className="wheel-body">
      <Dial {...dial} />
      <div className="wheel-data">
        <Pattern id={dial.id} change={change} />
        <dl>
          <div><dt>Angular span</dt><dd>{degrees}°</dd></div>
          <div><dt>Slot angle</dt><dd>{format(degrees / states.length)}°</dd></div>
          <div><dt>Crank rises</dt><dd>{rises}</dd></div>
          <div><dt>Period time</dt><dd>{ticks ? `${format(ticks / ticksPerMs)} ms` : "—"}</dd></div>
        </dl>
      </div>
    </div>
  </section>;
}

function waveform(levels: number[], bit: number, from: number, to: number, x: (i: number) => number) {
  let high = levels.at(from - 1)! & bit;
  let d = `M0 ${high ? 6 : 30}`;
  for (let i = from; i < to; i++) {
    const next = levels[i]! & bit;
    if (next === high) continue;
    high = next;
    d += `H${x(i).toFixed(3)}V${high ? 6 : 30}`;
  }
  return d + "H1000";
}

interface ScopeProps extends Cursor {
  period: Period;
  target: Target;
  setTarget: (target: Target) => void;
  caption: string;
  playing: boolean;
}

export function Scope({ period, target, setTarget, caption, playing, ...cursor }: ScopeProps) {
  const { slot, select } = cursor;
  const { levels, speeds, ticks, wheel } = period;
  const count = levels.length;
  const [timeAxis, setTimeAxis] = useState(false);
  const [scale, setScale] = useState(1);
  const maxZoom = 2 ** Math.min(5, Math.floor(Math.log2(count / 4)));
  const zoom = Math.min(maxZoom, scale);
  const page = Math.floor(slot * zoom / count);
  const from = Math.ceil(page * count / zoom);
  const to = Math.ceil((page + 1) * count / zoom);
  const timed = timeAxis && !!ticks[count];
  const { x, waves, labels } = useMemo(() => {
    const position = (i: number) => timed ? ticks[i]! / ticksPerMs : i * wheel.degrees / count;
    const start = position(from);
    const span = position(to) - start;
    const x = (i: number) => 1000 * (position(i) - start) / span;
    const waves = channels.map((_, i) => waveform(levels, 1 << i, from, to, x));
    const labels = Array.from({ length: 9 }, (_, i) => format(start + span * i / 8) + (timed ? " ms" : "°"));
    return { x, waves, labels };
  }, [count, from, levels, ticks, timed, to, wheel]);

  function inspect(el: HTMLElement, clientX: number) {
    const rect = el.getBoundingClientRect();
    const at = (clientX - rect.left) / rect.width * 1000;
    let i = from;
    while (i < to - 1 && x(i + 1) <= at) i++;
    select(i);
  }

  return <section className="panel scope">
    <div className="panel-top">
      <div className="flex items-center gap-3 flex-wrap">
        <h2><Activity />Signal preview</h2>
        <span className="caption">{caption}</span>
      </div>
      <div className="scope-tools flex items-center gap-3">
        <div className="segmented compact" role="group" aria-label="Horizontal axis">
          <button aria-pressed={!timed} onClick={() => setTimeAxis(false)}>Angle</button>
          <button aria-pressed={timed} disabled={!ticks[count]} onClick={() => setTimeAxis(true)}>Time</button>
        </div>
        <div className="zoom flex items-center">
          {zoom > 1 && <button className="icon" aria-label="Previous window" disabled={!page}
            onClick={() => select(Math.ceil((page - 1) * count / zoom))}><ChevronLeft /></button>}
          <button className="icon" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setScale(zoom / 2)}><Minus /></button>
          <button className="zoom-value mono" aria-label="Reset zoom" onClick={() => setScale(1)}>{zoom}×</button>
          <button className="icon" aria-label="Zoom in" disabled={zoom >= maxZoom} onClick={() => setScale(zoom * 2)}><Plus /></button>
          {zoom > 1 && <button className="icon" aria-label="Next window" disabled={page + 1 >= zoom}
            onClick={() => select(to)}><ChevronRight /></button>}
        </div>
      </div>
    </div>
    <div className="scope-body">
      <div className="channel-names">
        {channels.map((channel, i) => <div key={channel}>
          <span>{channel}</span><span className="gpio mono">GPIO {pins[target][i]}</span>
        </div>)}
      </div>
      <div className="plot" tabIndex={0} role="slider" aria-label="Signal cursor slot"
        aria-valuemin={0} aria-valuemax={count - 1} aria-valuenow={slot}
        onKeyDown={e => keyStep(e, count, cursor)}
        onPointerMove={e => { if (!playing && (e.pointerType === "mouse" || e.buttons)) inspect(e.currentTarget, e.clientX); }}
        onPointerDown={e => inspect(e.currentTarget, e.clientX)}>
        <div className="grid-lines">
          {Array.from({ length: 33 }, (_, i) => <i key={i} />)}
        </div>
        {waves.map((d, i) => <svg key={i} viewBox="0 0 1000 36" preserveAspectRatio="none" aria-hidden>
          <path d={d + "V30H0Z"} fill="currentColor" opacity=".08" />
          <path d={d} stroke="currentColor" fill="none" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        </svg>)}
        <div className="cursor" style={{ left: `${x(slot) / 10}%` }} />
        <div className="axis mono">{labels.map((text, i) =>
          <span key={i} style={{ left: `${i * 12.5}%` }}>{text}</span>)}</div>
      </div>
    </div>
    <footer className="scope-foot">
      <div className="readout mono">
        <Crosshair size={16} aria-hidden />
        <span>Slot {slot}</span><span>{format(slot * wheel.degrees / count)}°</span>
        <span>{ticks[count] ? `${format(ticks[slot]! / ticksPerMs)} ms` : "—"}</span>
        <span>{format(speeds[slot]!)} RPM</span>
      </div>
      <label className="pin-map flex items-center gap-2"><Cpu size={16} aria-hidden />Pin map
        <Select value={target} onChange={e => setTarget(e.target.value === "ESP32" ? "ESP32" : "ESP32-S3")}>
          <option>ESP32</option><option>ESP32-S3</option>
        </Select>
      </label>
    </footer>
  </section>;
}
