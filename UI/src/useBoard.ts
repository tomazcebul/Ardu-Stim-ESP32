// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import { Board, message, type Status } from "./serial.ts";
import type { Settings } from "./settings.ts";
import type { Scenario } from "./scenario.ts";

type Operation = "Connecting" | "Applying" | "Loading" | "Saving" | "Stopping" | "Disconnecting";

export function useBoard(loadSettings: (cfg: Settings) => void) {
  const session = useRef<Board | null>(null);
  const ticket = useRef(0);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<Operation | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const supported = window.isSecureContext && !!navigator.serial;

  async function failed(error: unknown) {
    const unit = session.current;
    session.current = null;
    setStatus(null);
    let detail = message(error);
    if (unit) {
      try {
        await unit.close();
      } catch (closeError) {
        detail += ` Port cleanup: ${message(closeError)}`;
      }
    }
    setNotice({ text: `${detail} Check outputs independently before reconnecting.`, error: true });
    setBusy(null);
  }

  async function connect() {
    setBusy("Connecting");
    setNotice(null);
    try {
      const port = await navigator.serial.requestPort();
      const unit = await Board.open(port);
      session.current = unit;
      loadSettings(unit.settings);
      setStatus(unit.status);
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") {
        setNotice({ text: "No serial port selected.", error: false });
      } else {
        setNotice({ text: `Connection failed. ${message(error)} Check the USB-UART port and simulator firmware.`, error: true });
      }
    } finally {
      setBusy(null);
    }
  }

  async function perform(label: Operation, action: (unit: Board) => Promise<void>) {
    const unit = session.current;
    if (!unit) throw Error("Connect a board first.");
    const id = ++ticket.current;
    setBusy(label);
    setNotice(null);
    try {
      await action(unit);
      if (id !== ticket.current) return;
      if (label === "Disconnecting") {
        await unit.close();
        session.current = null;
        setStatus(null);
      } else {
        setStatus(unit.status);
      }
      if (label === "Saving") {
        setNotice({ text: "Save requested. Reconnect after a power cycle to verify stored settings.", error: false });
      }
      setBusy(null);
    } catch (error) {
      if (id === ticket.current) await failed(error);
    }
  }

  useEffect(() => {
    const unit = session.current;
    if (!unit || !status || busy) return;
    const id = ticket.current;
    const timer = setTimeout(async () => {
      try {
        await unit.refresh();
        if (id === ticket.current) setStatus(unit.status);
      } catch (error) {
        if (id === ticket.current) await failed(error);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [status, busy]);

  const active = status?.state === "LIVE" || status?.state === "RUNNING" || busy === "Loading" || busy === "Applying";
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);

  return {
    supported, status, busy, notice, active, settings: session.current?.settings,
    dismiss: () => setNotice(null),
    connect,
    disconnect: () => perform("Disconnecting", unit => unit.stop()),
    stop: () => perform("Stopping", unit => unit.stop()),
    save: () => perform("Saving", unit => unit.save()),
    apply: (cfg: Settings) => perform("Applying", unit => unit.apply(cfg)),
    run: (plan: Scenario) => perform("Loading", unit => unit.run(plan)),
  };
}

export type Connection = ReturnType<typeof useBoard>;
