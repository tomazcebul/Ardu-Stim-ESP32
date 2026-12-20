// SPDX-License-Identifier: GPL-3.0-or-later
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CircleHelp, Info, ListOrdered, Moon, SlidersHorizontal, Square, Sun, TriangleAlert, Unplug, Usb, X } from "lucide-react";
import { format, type Target } from "./controls.tsx";
import { examples } from "./generated.ts";
import { Live } from "./Live.tsx";
import { parseScenario } from "./scenario.ts";
import { Scenarios } from "./Scenarios.tsx";
import { previewSettings } from "./settings.ts";
import { useBoard } from "./useBoard.ts";

function Help() {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button className="icon" aria-label="Bench guide" title="Bench guide" onClick={() => dialog.current?.showModal()}>
      <CircleHelp />
    </button>
    <dialog ref={dialog} aria-labelledby="guide" onKeyDown={e => {
      if (e.key === "Escape") e.currentTarget.close();
    }}>
      <div className="panel-top"><h2 id="guide">Bench guide</h2>
        <button className="icon" aria-label="Close guide" onClick={() => dialog.current?.close()}><X /></button>
      </div>
      <h3>Inspect without a board</h3>
      <p>Choose a trigger pattern, then point at a trace or click the wheel. Arrow keys move one slot.
        The wheel shows one complete table, including both revolutions for 720° patterns.
        The slow scan and plotted signals are models, not measurements.</p>
      <h3>Connect over USB</h3>
      <p>Use an isolated 3.3 V logic bench only. Do not connect to a vehicle, power drivers or live loads.
        Close other serial clients. In desktop Chrome or Edge, choose the ESP32 or ESP32-S3 USB-UART port.
        Opening it can reset the board. Connection reads the board settings but does not start output.</p>
      <p>Select the pin map manually. Start output sends the live settings. Apply changes updates them.
        To store them in flash, stop first, then save. Board RPM is the last generated value.</p>
      <h3>Run a scenario</h3>
      <p>Each step ramps to its end RPM by slot. Cam offsets are in slots: positive advances, negative retards.
        Actions repeat every period. SYNC marks slot zero, not necessarily TDC. MARK identifies affected slots.
        Import and export use .stim text files.</p>
      <p><strong>Use Stop before disconnecting.</strong> Closing the tab or losing USB can leave a separately powered board running.</p>
    </dialog>
  </>;
}

function App() {
  const [dark, setDark] = useState(document.documentElement.dataset.theme === "dark");
  const [live, setLive] = useState(true);
  const [cfg, setCfg] = useState(previewSettings);
  const [plan, setPlan] = useState(() => parseScenario(examples["60-2"]));
  const [target, setTarget] = useState<Target>("ESP32");
  const board = useBoard(setCfg);
  const { status, busy, notice } = board;
  const workspace = { target, setTarget, board };
  const themeLabel = dark ? "Use light theme" : "Use dark theme";
  return <>
    <header className="bar">
      <div className="wrap bar-inner">
        <h1><svg viewBox="0 0 36 36" aria-hidden>
          <path d="M6 22h6V11h7v14h6V14h5" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>Ardu-Stim</h1>
        <nav aria-label="Workspace">
          <button aria-pressed={live} onClick={() => setLive(true)}><SlidersHorizontal />Live control</button>
          <button aria-pressed={!live} onClick={() => setLive(false)}><ListOrdered />Scenarios</button>
        </nav>
        <div className="tools flex items-center">
          <Help />
          <button className="icon" title={themeLabel} aria-label={themeLabel} onClick={() => {
            document.documentElement.dataset.theme = dark ? "light" : "dark";
            setDark(!dark);
          }}>{dark ? <Sun /> : <Moon />}</button>
        </div>
        <div className="connection flex items-center gap-3">
          <span className={`status ${status ? "connected" : ""}`}>
            {busy ? `${busy}…` : status ? status.state : "Offline"}
            {status && board.active && <span className="mono">{format(status.rpm)} RPM</span>}
          </span>
          {status ? <>
            <button className="button stop" onClick={board.stop}
              disabled={busy === "Stopping" || busy === "Disconnecting"}><Square fill="currentColor" />Stop</button>
            <button className="icon" aria-label="Disconnect" title="Stop and disconnect" disabled={!!busy}
              onClick={board.disconnect}><Unplug /></button>
          </> : <button className="button connect" onClick={board.connect}
            disabled={!board.supported || !!busy}><Usb />Connect</button>}
        </div>
      </div>
    </header>
    <main className="wrap workspace">
      {!board.supported && <div className="notice" role="status"><Info />
        Preview works offline. For USB control, open this file in desktop Chrome or Edge with Web Serial enabled.</div>}
      {notice && <div className={`notice ${notice.error ? "warning" : ""}`} role={notice.error ? "alert" : "status"}>
        {notice.error ? <TriangleAlert /> : <Info />}<span>{notice.text}</span>
        <button className="icon ml-auto" aria-label="Dismiss message" onClick={board.dismiss}><X /></button>
      </div>}
      {board.active && <div className="notice warning" role="status"><TriangleAlert />
        Use Stop before disconnecting. Closing this tab may leave outputs active.</div>}
      {live ? <Live {...workspace} cfg={cfg} setCfg={setCfg} />
        : <Scenarios {...workspace} plan={plan} setPlan={setPlan} />}
    </main>
  </>;
}

createRoot(document.getElementById("root")!).render(<App />);
