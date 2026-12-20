// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from "react";
import { CopyPlus, Download, ListOrdered, Play, Plus, Trash2, Upload } from "lucide-react";
import { format, Numeric, Pattern, Playback, Select } from "./controls.tsx";
import { examples, wheels } from "./generated.ts";
import type { Workspace } from "./Live.tsx";
import { scenarioPeriod, ticksPerMs, timeline, type Timeline } from "./preview.ts";
import { actions, commands, hold, isAction, parseScenario, pulseEnd, scenarioError,
  type Action, type Scenario, type Step, type Wheel } from "./scenario.ts";
import { message } from "./serial.ts";
import { Scope } from "./Signals.tsx";

const dropNames = ["", "Crank", "Cam 1", "Crank + Cam 1", "Cam 2", "Crank + Cam 2", "Both cams", "All signals"];
const signed = (v: number) => !Number.isFinite(v) ? "—" : v > 0 ? `+${v}` : String(v);

function download(plan: Scenario) {
  const file = new Blob([commands(plan).join("\n") + "\n"], { type: "text/plain" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = `wheel-${plan.wheel}.stim`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function StepFields({ step, wheel, change }: { step: Step; wheel: Wheel; change: (edits: Partial<Step>) => void }) {
  const max = wheel.states.length - 1;
  const slots = useMemo(() => {
    const choices = (action: Action) => wheel.states.flatMap((_, i) => pulseEnd(wheel, action, i) > i ? [i] : []);
    return { MISS: choices("MISS"), EXTRA: choices("EXTRA") };
  }, [wheel]);
  const { action, arg } = step;
  return <>
    <div className="step-fields">
      <Numeric label="Periods" value={step.periods} min={1} max={65535} change={periods => change({ periods })} />
      <Numeric label="End RPM" value={step.rpm} min={10} max={10000} change={rpm => change({ rpm })} />
      <Numeric label="Cam 1 (slots)" value={step.cam1} min={-max} max={max} change={cam1 => change({ cam1 })} />
      <Numeric label="Cam 2 (slots)" value={step.cam2} min={-max} max={max} change={cam2 => change({ cam2 })} />
      <label className="field">Action
        <Select value={action} onChange={e => {
          const next = e.target.value;
          if (!isAction(next)) throw Error("Unknown scenario action.");
          const value = next === "DROP" ? 1 : next === "MISS" || next === "EXTRA" ? slots[next][0]! : 0;
          change({ action: next, arg: value });
        }}>
          {Object.entries(actions).map(([key, name]) =>
            <option key={key} value={key} disabled={(key === "MISS" || key === "EXTRA") && !slots[key].length}>
              {name}
            </option>)}
        </Select>
      </label>
      {action === "DROP" && <label className="field">Signals
        <Select value={arg} onChange={e => change({ arg: Number(e.target.value) })}>
          {dropNames.map((name, i) => i > 0 && <option key={i} value={i}>{name}</option>)}
        </Select>
      </label>}
      {(action === "MISS" || action === "EXTRA") && <label className="field">Crank slot
        <Select value={arg} onChange={e => change({ arg: Number(e.target.value) })}>
          {!slots[action].includes(arg) && <option value={arg} disabled>Invalid: {arg}</option>}
          {slots[action].map(i => <option key={i} value={i}>{i}</option>)}
        </Select>
      </label>}
      {action === "MARK" && <Numeric label="Marker slot" min={0} max={max} value={arg} change={arg => change({ arg })} />}
    </div>
    <p className="caption">1 slot = {format(wheel.degrees / (max + 1))}°. Positive advances the cam; negative retards it.</p>
  </>;
}

function Profile({ trace, position, seek }: { trace: Timeline; position: number; seek: (i: number) => void }) {
  const { segments, periods, ticks } = trace;
  const peak = Math.max(segments[0]!.start, ...segments.map(s => s.step.rpm));
  const y = (rpm: number) => 37 - 32 * rpm / peak;
  const x = (p: number) => 400 * p / periods;
  const d = `M0 ${y(segments[0]!.start)}` + segments.map(({ first, step }) =>
    `L${x(first + step.periods)} ${y(step.rpm)}`).join("");
  return <div className="profile">
    <div className="flex items-center justify-between gap-2">
      <span>Period {format(position + 1)} / {format(periods)}</span>
      <span className="mono">{(ticks / ticksPerMs / 1000).toFixed(3)} s</span>
    </div>
    <div className="profile-graph">
      <svg viewBox="0 0 400 38" preserveAspectRatio="none" aria-hidden>
        {segments.map(({ first, step }) => step.action !== "NONE" &&
          <rect key={first} x={x(first)} width={Math.max(1, x(step.periods))} height="38" fill="var(--cp-highlight)" />)}
        <path d={`${d}V38H0Z`} fill="var(--cp-accent-soft)" />
        <path d={d} fill="none" stroke="var(--cp-accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <line x1={x(position + 0.5)} x2={x(position + 0.5)} y2="38" stroke="var(--cp-text)" vectorEffect="non-scaling-stroke" />
      </svg>
      <input type="range" aria-label="Preview period" min="1" max={periods} value={position + 1}
        onChange={e => seek(e.target.valueAsNumber - 1)} />
    </div>
  </div>;
}

interface ScenarioProps extends Workspace {
  plan: Scenario;
  setPlan: (plan: Scenario) => void;
}

export function Scenarios({ plan, setPlan, board, target, setTarget }: ScenarioProps) {
  const [index, setIndex] = useState(0);
  const [offset, setOffset] = useState(0);
  const [cursor, setCursor] = useState<number | null>(null);
  const [play, setPlay] = useState(false);
  const [fileError, setFileError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { steps } = plan;
  const wheel = wheels[plan.wheel]!;
  const selected = steps[index]!;
  const error = scenarioError(plan);
  const trace = useMemo(() => error ? undefined : timeline(plan), [plan, error]);
  const position = trace ? trace.segments[index]!.first + offset : 0;
  const period = useMemo(() => trace && scenarioPeriod(trace, position), [trace, position]);
  const marker = period?.levels.findIndex(v => v & 16) ?? -1;
  const slot = cursor ?? Math.max(0, marker);
  const playing = play && !board.status && !board.busy && !!trace;
  const canRun = board.status?.state === "IDLE" || board.status?.state === "DONE";

  function focusStep(i: number, local = 0) {
    setIndex(i);
    setOffset(local);
    setCursor(null);
  }

  function seek(i: number) {
    if (!trace) throw Error("Correct the scenario before seeking.");
    const next = trace.segments.findIndex(segment => i < segment.first + segment.step.periods);
    focusStep(next, i - trace.segments[next]!.first);
  }

  useEffect(() => {
    if (!playing || !trace) {
      setPlay(false);
      return;
    }
    const timer = setTimeout(() => {
      if (position + 1 < trace.periods) seek(position + 1);
      else setPlay(false);
    }, 500);
    return () => clearTimeout(timer);
  }, [playing, position, trace]);

  useEffect(() => {
    const container = list.current;
    const row = container?.children[index];
    if (container && row instanceof HTMLElement) {
      if (row.offsetTop < container.scrollTop) container.scrollTop = row.offsetTop;
      if (row.offsetTop + row.offsetHeight > container.scrollTop + container.clientHeight) {
        container.scrollTop = row.offsetTop + row.offsetHeight - container.clientHeight;
      }
    }
  }, [index]);

  function edit(changes: Partial<Scenario>, nextIndex = index) {
    setPlay(false);
    setFileError("");
    setPlan({ ...plan, ...changes });
    focusStep(nextIndex);
  }

  async function importFile(file: File) {
    setPlay(false);
    try {
      edit(parseScenario(await file.text()), 0);
    } catch (error) {
      setFileError(`Import failed: ${message(error)}`);
    }
  }

  return <>
    <section className="panel editor">
      <div className="panel-top">
        <h2><ListOrdered />Scenario editor</h2>
        <div className="editor-tools flex flex-wrap items-center gap-2">
          <Select aria-label="Load example or new scenario" value="" onChange={e => {
            const name = e.target.value;
            if (name === "new") edit({ steps: [hold(plan.start)] }, 0);
            else if (name === "60-2" || name === "36-1") edit(parseScenario(examples[name]), 0);
          }}>
            <option value="" disabled>Examples</option>
            <option value="60-2">60-2 · Faults</option>
            <option value="36-1">36-1 · Ramps</option>
            <option value="new">New scenario</option>
          </Select>
          <input type="file" accept=".stim,text/plain" hidden ref={input} onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importFile(file);
          }} />
          <button className="button" onClick={() => input.current?.click()}><Upload />Import</button>
          <button className="button" disabled={!!error} onClick={() => download(plan)}><Download />Export</button>
          {board.status ? <button className="button primary" disabled={!canRun || !!board.busy || !!error}
            onClick={() => board.run(plan)}><Play />Run scenario</button> :
            <Playback playing={playing} disabled={!!error || !!board.busy} toggle={() => {
              if (!playing && trace && position + 1 === trace.periods) seek(0);
              setPlay(!playing);
            }} />}
        </div>
      </div>
      {board.status && !canRun && <p className="caption">Stop the current output before running a new scenario.</p>}
      {fileError && <p className="error" role="alert">{fileError}</p>}
      <div className="scenario-config">
        <Pattern id={plan.wheel} change={wheel => edit({ wheel })} />
        <Numeric label="Start RPM" value={plan.start} min={10} max={10000} change={start => edit({ start })} />
        {trace && <Profile trace={trace} position={position} seek={i => { setPlay(false); seek(i); }} />}
      </div>
      <div className="editor-body">
        <div className="sequence">
          <div className="flex items-center justify-between">
            <h3>Steps <span className="caption">{steps.length} / 32</span></h3>
            <button className="add" disabled={steps.length >= 32} onClick={() =>
              edit({ steps: [...steps, hold(steps.at(-1)!.rpm)] }, steps.length)}><Plus size={16} />Add step</button>
          </div>
          <div className="sequence-row legend">
            <span>#</span><span>Periods</span><span>End RPM</span><span>Cam 1</span><span>Cam 2</span><span>Action</span>
          </div>
          <div className="rows" ref={list} role="group" aria-label="Scenario steps">
            {steps.map((step, i) => <button key={i} className="sequence-row" aria-pressed={i === index}
              onClick={() => { setPlay(false); focusStep(i); }}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <span>{step.periods || "—"}</span><span>{step.rpm ? format(step.rpm) : "—"}</span>
              <span>{signed(step.cam1)}</span><span>{signed(step.cam2)}</span>
              <span>{step.action === "NONE" ? "—" : `${step.action} ${Number.isFinite(step.arg) ? step.arg : "—"}`}</span>
            </button>)}
          </div>
        </div>
        <div className="step-edit">
          <div className="flex items-center justify-between">
            <h3>Step {index + 1}</h3>
            <div className="flex gap-1">
              <button className="icon" title="Duplicate step" aria-label="Duplicate step" disabled={steps.length >= 32}
                onClick={() => edit({ steps: [...steps.slice(0, index + 1), ...steps.slice(index)] }, index + 1)}><CopyPlus /></button>
              <button className="icon" title="Delete step" aria-label="Delete step" disabled={steps.length === 1}
                onClick={() => edit({ steps: steps.filter((_, i) => i !== index) }, Math.min(index, steps.length - 2))}><Trash2 /></button>
            </div>
          </div>
          <StepFields step={selected} wheel={wheel} change={changes =>
            edit({ steps: steps.map((step, i) => i === index ? { ...step, ...changes } : step) })} />
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    {period && <Scope period={period} slot={slot} select={v => { setPlay(false); setCursor(v); }}
      target={target} setTarget={setTarget} playing={playing}
      caption={`Step ${index + 1} · Period ${format(position + 1)}${playing ? " · 2 periods/s preview" : " · Simulated"}`} />}
  </>;
}
