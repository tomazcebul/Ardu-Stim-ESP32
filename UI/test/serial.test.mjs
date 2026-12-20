// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { examples, wheels } from "../src/generated.ts";
import { commands, parseScenario } from "../src/scenario.ts";
import { Board } from "../src/serial.ts";
import { decodeSettings, encodeSettings, previewSettings } from "../src/settings.ts";

const example = parseScenario(examples["60-2"]);
const reply = [2, 28, 1, 33, 10, 100, 0, 112, 23, 232, 3, 1, 3, 144, 1, 44, 1, 1];

class Port {
  sent = [];
  settings = Uint8Array.from(reply);
  state = "IDLE 0";
  readable = new ReadableStream({ start: controller => { this.rx = controller; } });
  writable = new WritableStream({ write: bytes => {
    const request = bytes[0] === 0x63 ? bytes : new TextDecoder().decode(bytes);
    this.sent.push(request);
    if (!this.intercept?.(request)) this.respond(request);
  } });

  open(options) {
    assert.equal(options.baudRate, 115200);
    this.send("rst:0x1\nready\r\n");
  }

  close() {
    assert.equal(this.readable.locked || this.writable.locked, false);
    this.closed = true;
  }

  send(data) {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    for (const part of [bytes.slice(0, 1), bytes.slice(1, -1), bytes.slice(-1)]) {
      if (part.length) this.rx.enqueue(part);
    }
  }

  respond(command) {
    if (command instanceof Uint8Array) {
      this.settings = command.slice();
      this.settings[0] = 2;
      this.state = "LIVE 3000";
    } else if (command === "!STATUS\n") this.send(`OK ESP32-STIM ${this.state}\r\n`);
    else if (command === "n") this.send("64\r\n");
    else if (command === "L") this.send(wheels.map(w => `${w.name}\r\n`).join(""));
    else if (command === "C") this.send(this.settings);
    else if (command !== "s") {
      if (command === "!STOP\n") this.state = "IDLE 0";
      if (command === "!RUN\n") this.state = "RUNNING 3000";
      this.send("OK\r\n");
    }
  }
}

test("identity and catalog must match before any settings write", async () => {
  for (const [command, response, problem] of [
    ["!STATUS\n", "OK another device\r\n", /ESP32-STIM/],
    ["!STATUS\n", "OK ESP32-STIM IDLE 0\n", /identity/],
    ["n", "62\r\n", /counts/],
    ["L", "unrecognized\r\n", /Pattern 0/],
  ]) {
    const port = new Port();
    port.intercept = request => {
      if (request !== command) return false;
      port.send(response);
      return true;
    };
    await assert.rejects(Board.open(port, 0), problem);
    assert.equal(port.sent.at(-1), command);
    assert.ok(port.closed);
  }
});

test("reset chatter, split binary settings containing LF and !, and readback before status", async () => {
  const port = new Port();
  const board = await Board.open(port, 0);
  assert.deepEqual(port.sent, ["!STATUS\n", "n", "L", "C"]);
  assert.equal(board.settings.fixed, 2593);
  assert.equal(board.settings.offset, 300);
  assert.equal(board.settings.dynamic, true);
  assert.deepEqual([...encodeSettings(board.settings)], [99, ...reply.slice(1)]);
  await board.apply(previewSettings);
  assert.deepEqual([...port.sent[4]], [99, 4, 1, 184, 11, 250, 0, 160, 15, 232, 3, 0, 3, 144, 1, 0, 0, 0]);
  assert.deepEqual(port.sent.slice(5), ["C", "!STATUS\n"]);
  assert.deepEqual(board.status, { state: "LIVE", rpm: 3000 });
  await board.stop();
  await board.save();
  assert.deepEqual(port.sent.slice(-4), ["!STOP\n", "!STATUS\n", "s", "!STATUS\n"]);
  await board.close();
});

test("invalid settings do not start output, including hidden fields and malformed flags", async () => {
  const port = new Port();
  const board = await Board.open(port, 0);
  for (const edits of [{ fixed: -1 }, { high: 250 }, { interval: 199 }, { offset: 360 },
    { compression: true, limit: 19 }, { compression: true, type: 2 }]) {
    await assert.rejects(board.apply({ ...previewSettings, ...edits }));
  }
  assert.equal(port.sent.length, 4);
  for (const index of [11, 17]) {
    const invalid = Uint8Array.from(reply);
    invalid[index] = 2;
    assert.throws(() => decodeSettings(invalid), /packet/);
  }
  await board.close();
});

test("a readback mismatch requests and confirms stop", async () => {
  const port = new Port();
  const board = await Board.open(port, 0);
  port.intercept = request => request instanceof Uint8Array;
  await assert.rejects(board.apply(previewSettings), /readback/);
  assert.deepEqual(port.sent.slice(-2), ["!STOP\n", "!STATUS\n"]);
  await board.close();
});

test("polling cannot interleave an upload, live settings cannot overwrite a running script", async () => {
  const port = new Port();
  const board = await Board.open(port, 0);
  await Promise.all([board.run(example), board.refresh()]);
  assert.deepEqual(port.sent.slice(4),
    [...commands(example).map(line => line + "\n"), "!RUN\n", "!STATUS\n", "!STATUS\n"]);
  assert.equal(board.status.state, "RUNNING");
  await assert.rejects(board.apply(previewSettings), /Stop/);
  assert.ok(port.sent.every(value => typeof value === "string"));
  await board.close();
});

test("stop during upload cancels queued work before RUN, then confirms idle", async () => {
  const port = new Port();
  const board = await Board.open(port, 0);
  let stopped;
  port.intercept = command => {
    if (command.startsWith("!STEP")) stopped = board.stop();
  };
  const running = board.run(example);
  const poll = board.refresh();
  await running;
  await Promise.all([stopped, poll]);
  assert.deepEqual(port.sent.slice(4), ["!BEGIN 4 3000\n", "!STEP 10 3000 0 0\n", "!STOP\n", "!STATUS\n"]);
  assert.equal(board.status.state, "IDLE");
  await board.close();
});

test("stop takes priority over the status poll during the final run acknowledgement", async () => {
  const port = new Port();
  const board = await Board.open(port, 0);
  let stopped;
  port.intercept = command => {
    if (command === "!RUN\n") stopped = board.stop();
  };
  await board.run(example);
  await stopped;
  assert.deepEqual(port.sent.slice(-3), ["!RUN\n", "!STOP\n", "!STATUS\n"]);
  assert.equal(board.status.state, "IDLE");
  await board.close();
});

test("timeout, firmware failure or disconnect invalidates all queued operations", async () => {
  for (const [failure, expected] of [["timeout", /timeout/], ["error", /ERR timing/], ["unplug", /lost/]]) {
    const port = new Port();
    const board = await Board.open(port, 0, 100);
    port.intercept = () => {
      if (failure === "unplug") port.rx.close();
      if (failure === "error") port.send("ERR timing\r\n");
      return true;
    };
    await Promise.all([assert.rejects(board.run(example), expected), assert.rejects(board.refresh(), expected)]);
    assert.deepEqual(port.sent.slice(4), ["!BEGIN 4 3000\n"]);
    await board.close();
    assert.ok(port.closed);
  }
});
