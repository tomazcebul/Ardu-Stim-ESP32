// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useState } from "react";
import { Gauge, Minus, Play, Plus, Save, SlidersHorizontal } from "lucide-react";
import { format, Numeric, pins, Playback, Select, Toggle, type Target } from "./controls.tsx";
import { Scope, WheelCard } from "./Signals.tsx";
import { wheels } from "./generated.ts";
import { livePeriod, liveSpeed } from "./preview.ts";
import { cylinders, sameSettings, settingsError, type Settings } from "./settings.ts";
import type { Connection } from "./useBoard.ts";

const choices = [
  ["fixed", "Fixed RPM"], ["sweep", "Sweep"], ["pot", "Potentiometer"],
] as const;

function SpeedSlider({ value, max, label, change }: {
  value: number; max: number; label: string; change: (n: number) => void;
}) {
  const pct = 100 * value / max;
  return <input className="speed-slider" type="range" min={0} max={max} value={Number.isFinite(value) ? value : 0}
    aria-label={label} style={{ backgroundSize: `${Math.min(100, Math.max(0, pct))}% 100%` }}
    onChange={e => change(e.target.valueAsNumber)} />;
}

export interface Workspace {
  board: Connection;
  target: Target;
  setTarget: (target: Target) => void;
}

interface LiveProps extends Workspace {
  cfg: Settings;
  setCfg: (value: Settings) => void;
}

export function Live({ board, cfg, setCfg, target, setTarget }: LiveProps) {
  const [adc, setAdc] = useState(200);
  const [play, setPlay] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [position, setPosition] = useState<number | null>(null);
  const wheel = wheels[cfg.wheel]!;
  const n = wheel.states.length;
  const error = settingsError(cfg);
  const rpm = error ? 0 : liveSpeed(cfg, elapsed, adc);
  const period = useMemo(() => error ? undefined : livePeriod(cfg, rpm), [cfg, rpm, error]);
  const canPlay = !board.status && !board.busy && !error && (cfg.mode === "sweep" || rpm > 0);
  const playing = play && canPlay;
  const slot = position === null ? Math.max(0, wheel.states.findIndex(mask => mask & 2)) : Math.min(position, n - 1);
  const state = board.status?.state;
  const scripted = state && state !== "IDLE" && state !== "LIVE";
  const applied = !error && board.settings && sameSettings(cfg, board.settings);
  const fixed = cfg.mode === "fixed";

  useEffect(() => {
    if (!playing) {
      setPlay(false);
      return;
    }
    const start = performance.now();
    const timer = setInterval(() => {
      const ms = performance.now() - start;
      setElapsed(elapsed + ms);
      setPosition((slot + Math.floor(ms * n / 6000)) % n);
    }, 40);
    return () => clearInterval(timer);
  }, [playing, n]);

  function edit(changes: Partial<Settings>) {
    setCfg({ ...cfg, ...changes });
    if ("mode" in changes || "wheel" in changes) {
      setPlay(false);
      setPosition(null);
      setElapsed(0);
    }
  }

  function select(next: number) {
    setPlay(false);
    setPosition(next);
  }

  return <>
    <div className="instruments">
      <section className="panel speed">
        <div className="panel-top">
          <h2><Gauge />Engine speed</h2>
          {board.status && <span className="tag">{applied ? "Board settings" : "Not applied"}</span>}
        </div>
        <div className="segmented speed-modes" role="group" aria-label="Speed mode">
          {choices.map(([mode, label]) => <button key={mode} aria-pressed={cfg.mode === mode}
            onClick={() => edit({ mode })}>{label}</button>)}
        </div>
        <div className="speed-controls">
          <div className={`speed-value ${fixed ? "" : "small"}`}>
            {fixed && <button className="nudge" aria-label="Decrease by 100 RPM" disabled={cfg.fixed <= 0 || !!error}
              onClick={() => edit({ fixed: Math.max(cfg.fixed - 100, 0) })}><Minus /></button>}
            <div className="digits">
              {fixed ? <input type="number" inputMode="numeric" min="0" max="10000" required aria-label="Target RPM"
                value={Number.isFinite(cfg.fixed) ? cfg.fixed : ""} onFocus={e => e.target.select()}
                style={{ width: `${Math.min(6, Math.max(1, String(cfg.fixed).length))}ch` }}
                onChange={e => edit({ fixed: e.target.valueAsNumber })} /> : <span>{format(rpm)}</span>}
              <span className="unit">RPM</span>
            </div>
            {fixed && <button className="nudge" aria-label="Increase by 100 RPM" disabled={cfg.fixed >= 10000 || !!error}
              onClick={() => edit({ fixed: Math.min(cfg.fixed + 100, 10000) })}><Plus /></button>}
          </div>
          {fixed && <div>
            <SpeedSlider label="Fixed speed slider" max={10000} value={cfg.fixed} change={fixed => edit({ fixed })} />
            <div className="scale mono">{[0, 2500, 5000, 7500, 10000].map(v => <span key={v}>{format(v)}</span>)}</div>
          </div>}
          {cfg.mode === "sweep" && <div className="grid grid-cols-3 gap-3">
            <Numeric label="Low RPM" value={cfg.low} min={0} max={9999} change={low => edit({ low })} />
            <Numeric label="High RPM" value={cfg.high} min={1} max={10000} change={high => edit({ high })} />
            <Numeric label="µs / RPM" value={cfg.interval} min={200} max={10000} change={interval => edit({ interval })} />
          </div>}
          {cfg.mode === "pot" && <div>
            <SpeedSlider label="Simulated ADC" max={1023} value={adc} change={setAdc} />
            <div className="flex justify-between caption">
              <span>Preview ADC: {adc} / 1023</span><span>GPIO {pins[target][5]} · 9,000 RPM cap</span>
            </div>
          </div>}
        </div>
        {cfg.compression && <div className="compression">
          <div className="grid grid-cols-3 gap-3">
            <label className="field">Cylinders
              <Select value={cfg.type} onChange={e => edit({ type: Number(e.target.value) })}>
                {!cylinders.has(cfg.type) && <option value={cfg.type} disabled>Choose</option>}
                {Array.from(cylinders, ([type, count]) => <option key={type} value={type}>{count}</option>)}
              </Select>
            </label>
            <Numeric label="Limit RPM" min={20} max={1000} value={cfg.limit} change={limit => edit({ limit })} />
            <Numeric label="Offset (°)" min={0} max={359} value={cfg.offset} change={offset => edit({ offset })} />
          </div>
          <Toggle label="Dynamic amplitude" checked={cfg.dynamic} change={dynamic => edit({ dynamic })} />
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
        {scripted && <p className="caption">Stop the loaded scenario before using live controls.</p>}
        <div className="speed-actions">
          <Toggle label="Compression" checked={cfg.compression} change={compression => edit({ compression })} />
          {board.status ? <div className="flex items-center gap-2">
            <button className="button" title="Stop after applying, then save the board settings to flash"
              disabled={!!board.busy || state !== "IDLE" || !applied} onClick={board.save}><Save />Save</button>
            <button className="button primary" onClick={() => board.apply(cfg)}
              disabled={!!error || !!board.busy || !!scripted || (state === "LIVE" && applied)}>
              {state === "LIVE" ? <><SlidersHorizontal />Apply changes</> : <><Play />Start output</>}
            </button>
          </div> : <Playback playing={playing} toggle={() => setPlay(!playing)} disabled={!canPlay} />}
        </div>
      </section>
      <WheelCard id={cfg.wheel} period={period} slot={slot} select={select} change={wheel => edit({ wheel })} />
    </div>
    {period && <Scope period={period} slot={slot} select={select} target={target} setTarget={setTarget}
      playing={playing} caption={playing ? "Slow scan · 6 s per period" : !rpm ? "Zero RPM · outputs low" :
        cfg.mode === "fixed" ? "Simulated" : "Simulated · speed snapshot"} />}
  </>;
}
