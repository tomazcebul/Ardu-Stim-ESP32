// SPDX-License-Identifier: GPL-3.0-or-later
import { wheels } from "./generated.ts";
import { commands, type Scenario } from "./scenario.ts";
import { decodeSettings, encodeSettings, sameSettings, type Settings } from "./settings.ts";

export type State = "IDLE" | "LIVE" | "READY" | "RUNNING" | "DONE";
export interface Status {
  state: State;
  rpm: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function parseStatus(line: string): Status {
  const [, state, value] = /^OK ESP32-STIM ([A-Z]+) (\d+)$/.exec(line) ?? [];
  const rpm = Number(value);
  if ((state !== "IDLE" && state !== "LIVE" && state !== "READY" && state !== "RUNNING" && state !== "DONE")
    || rpm > 10000 || (state !== "LIVE" && state !== "RUNNING" && rpm !== 0)) {
    throw Error("Expected a valid ESP32-STIM status. Check the port and firmware.");
  }
  return { state, rpm };
}

class Wire {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private readonly port: SerialPort;
  private readonly timeout: number;
  private buffer = new Uint8Array(0);

  constructor(port: SerialPort, timeout: number) {
    if (!port.readable || !port.writable) throw Error("Serial streams are unavailable.");
    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();
    this.port = port;
    this.timeout = timeout;
  }

  private async more() {
    const chunk = await this.reader.read();
    if (chunk.done) throw Error("Serial connection lost.");
    const next = new Uint8Array(this.buffer.length + chunk.value.length);
    next.set(this.buffer);
    next.set(chunk.value, this.buffer.length);
    this.buffer = next;
  }

  private async line(boot = false) {
    while (!this.buffer.includes(10)) {
      if (this.buffer.length > 1024) throw Error("Serial reply too long.");
      await this.more();
    }
    const end = this.buffer.indexOf(10);
    const cr = this.buffer[end - 1] === 13;
    if (!cr && !boot) throw Error("Incomplete serial reply. Expected CRLF.");
    const text = decoder.decode(this.buffer.subarray(0, cr ? end - 1 : end));
    this.buffer = this.buffer.subarray(end + 1);
    if (text.startsWith("ERR ")) throw Error(`Firmware: ${text}`);
    if (!cr && text.startsWith("OK")) throw Error("Malformed board identity.");
    return text;
  }

  private async exchange<T>(command: string, response: () => Promise<T>, prefix?: Uint8Array) {
    const request = async () => {
      // The binary 'c' and 's' writes have no acknowledgement. Follow with a read.
      if (prefix) await this.writer.write(prefix);
      await this.writer.write(encoder.encode(command));
      return response();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([request(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(`Serial timeout on ${command.trim()}.`)), this.timeout);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  status(boot = false, save = false) {
    return this.exchange("!STATUS\n", async () => {
      let reply = await this.line(boot);
      // A USB-UART reset may have left boot ROM diagnostics in the input buffer.
      while (boot && !reply.startsWith("OK")) reply = await this.line(true);
      return parseStatus(reply);
    }, save ? encoder.encode("s") : undefined);
  }

  async checkCatalog() {
    const count = await this.exchange("n", () => this.line());
    if (count !== String(wheels.length)) throw Error("Board and console have different pattern counts.");
    await this.exchange("L", async () => {
      for (const [id, wheel] of wheels.entries()) {
        if (await this.line() !== wheel.name) throw Error(`Pattern ${id} differs. Use the matching firmware.`);
      }
    });
  }

  settings(write?: Uint8Array) {
    return this.exchange("C", async () => {
      if (!this.buffer.length) await this.more();
      if (this.buffer[0] === 69) throw Error(`Unexpected settings reply: ${await this.line()}`);
      while (this.buffer.length < 18) await this.more();
      const cfg = decodeSettings(this.buffer.subarray(0, 18));
      this.buffer = this.buffer.subarray(18);
      return cfg;
    }, write);
  }

  ack(command: string) {
    return this.exchange(command + "\n", async () => {
      if (await this.line() !== "OK") throw Error(`No acknowledgement for ${command.split(" ")[0]}.`);
    });
  }

  async close() {
    try {
      await this.reader.cancel();
    } finally {
      this.reader.releaseLock();
      this.writer.releaseLock();
      await this.port.close();
    }
  }
}

export class Board {
  status: Status;
  settings: Settings;
  private readonly wire: Wire;
  private pending = Promise.resolve();
  private generation = 0;
  private closing?: Promise<void>;

  private constructor(wire: Wire, status: Status, settings: Settings) {
    this.wire = wire;
    this.status = status;
    this.settings = settings;
  }

  static async open(port: SerialPort, resetMs = 2000, timeoutMs = 2000) {
    await port.open({ baudRate: 115200, dataBits: 8, parity: "none", stopBits: 1, flowControl: "none", bufferSize: 4096 });
    let wire: Wire | undefined;
    try {
      wire = new Wire(port, timeoutMs);
      await new Promise(resolve => setTimeout(resolve, resetMs));
      const status = await wire.status(true);
      await wire.checkCatalog();
      return new Board(wire, status, await wire.settings());
    } catch (error) {
      if (wire) await wire.close();
      else await port.close();
      throw error;
    }
  }

  // Serialize complete operations, not just individual writes. A failed exchange
  // invalidates the queue: a late reply must never satisfy a different request.
  private enqueue(operation: (cancelled: () => boolean) => Promise<void>) {
    const generation = this.generation;
    const cancelled = () => generation !== this.generation;
    this.pending = this.pending.then(async () => {
      if (this.closing) throw Error("Serial port is closed.");
      if (!cancelled()) await operation(cancelled);
    });
    return this.pending;
  }

  refresh() {
    return this.enqueue(async () => { this.status = await this.wire.status(); });
  }

  async apply(cfg: Settings) {
    const packet = encodeSettings(cfg);
    return this.enqueue(async cancelled => {
      if (this.status.state !== "IDLE" && this.status.state !== "LIVE") throw Error("Stop the scenario first.");
      const settings = await this.wire.settings(packet);
      if (!sameSettings(settings, cfg)) {
        await this.stopNow();
        throw Error("Settings readback differs. Output stopped.");
      }
      this.settings = settings;
      if (cancelled()) return;
      this.status = await this.wire.status();
      if (this.status.state !== "LIVE") throw Error("Board did not enter live mode.");
    });
  }

  save() {
    return this.enqueue(async () => {
      if (this.status.state !== "IDLE") throw Error("Stop output before saving.");
      this.status = await this.wire.status(false, true);
      if (this.status.state !== "IDLE") throw Error("Board not idle after save request.");
    });
  }

  async run(plan: Scenario) {
    const lines = commands(plan);
    return this.enqueue(async cancelled => {
      if (this.status.state !== "IDLE" && this.status.state !== "DONE") throw Error("Stop the board first.");
      for (const line of [...lines, "!RUN"]) {
        if (cancelled()) return;
        await this.wire.ack(line);
      }
      if (cancelled()) return;
      this.status = await this.wire.status();
      if (this.status.state !== "RUNNING" && this.status.state !== "DONE") throw Error("Scenario did not start.");
    });
  }

  private async stopNow() {
    await this.wire.ack("!STOP");
    this.status = await this.wire.status();
    if (this.status.state !== "IDLE") throw Error("Stop not confirmed.");
  }

  stop() {
    this.generation++;
    return this.enqueue(() => this.stopNow());
  }

  close() {
    this.generation++;
    this.closing ??= this.wire.close();
    return this.closing;
  }
}
