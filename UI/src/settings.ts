// SPDX-License-Identifier: GPL-3.0-or-later
import { wheels } from "./generated.ts";

const modes = ["sweep", "fixed", "pot"] as const;
export const cylinders = new Map([[1, 2], [3, 4], [4, 6], [5, 8]]);

export interface Settings {
  wheel: number;
  mode: typeof modes[number];
  fixed: number;
  low: number;
  high: number;
  interval: number;
  compression: boolean;
  type: number;
  limit: number;
  offset: number;
  dynamic: boolean;
}

export const previewSettings: Settings = {
  wheel: 4, mode: "fixed", fixed: 3000, low: 250, high: 4000, interval: 1000,
  compression: false, type: 3, limit: 400, offset: 0, dynamic: false,
};

export function inRange(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function settingsError(cfg: Settings) {
  if (!wheels[cfg.wheel] || !modes.includes(cfg.mode)) return "Unknown wheel or speed mode.";
  if (!inRange(cfg.fixed, 0, 10000)) return "Fixed speed must be 0 to 10,000 RPM.";
  if (!inRange(cfg.low, 0, 9999) || !inRange(cfg.high, cfg.low + 1, 10000)) {
    return "Set whole sweep speeds between 0 and 10,000 RPM, with low below high.";
  }
  if (!inRange(cfg.interval, 200, 10000)) return "Sweep interval must be 200 to 10,000 µs per RPM.";
  if (cfg.compression && !cylinders.has(cfg.type)) return "Select a cylinder count.";
  if (!inRange(cfg.limit, cfg.compression ? 20 : 0, 1000)) return "Set the compression limit to 20 to 1,000 RPM.";
  if (!inRange(cfg.offset, 0, 359)) return "Compression offset must be 0 to 359 degrees.";
}

export function encodeSettings(cfg: Settings) {
  const error = settingsError(cfg);
  if (error) throw Error(error);
  const bytes = new Uint8Array(18);
  const view = new DataView(bytes.buffer);
  bytes.set([0x63, cfg.wheel, modes.indexOf(cfg.mode)]);
  view.setUint16(3, cfg.fixed, true);
  view.setUint16(5, cfg.low, true);
  view.setUint16(7, cfg.high, true);
  view.setUint16(9, cfg.interval, true);
  bytes[11] = Number(cfg.compression);
  bytes[12] = cfg.type;
  view.setUint16(13, cfg.limit, true);
  view.setUint16(15, cfg.offset, true);
  bytes[17] = Number(cfg.dynamic);
  return bytes;
}

export function decodeSettings(bytes: Uint8Array): Settings {
  const mode = modes[bytes[2]!];
  if (bytes.length !== 18 || bytes[0] !== 2 || !mode || bytes[11]! > 1 || bytes[17]! > 1) {
    throw Error("Invalid version 2 settings packet.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const cfg = {
    wheel: bytes[1]!, mode, fixed: view.getUint16(3, true),
    low: view.getUint16(5, true), high: view.getUint16(7, true), interval: view.getUint16(9, true),
    compression: Boolean(bytes[11]), type: bytes[12]!, limit: view.getUint16(13, true),
    offset: view.getUint16(15, true), dynamic: Boolean(bytes[17]),
  };
  const error = settingsError(cfg);
  if (error) throw Error(`Invalid board settings: ${error}`);
  return cfg;
}

export function sameSettings(a: Settings, b: Settings) {
  const bytes = encodeSettings(a);
  return encodeSettings(b).every((value, index) => value === bytes[index]);
}
