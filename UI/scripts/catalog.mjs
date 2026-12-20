// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const source = name => readFileSync(`../ardustim/ardustim/${name}`, "utf8")
  .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
const definitions = source("wheel_defs.h");
const count = definitions.match(/typedef\s+enum\s*\{([^}]+)MAX_WHEELS,/)[1]
  .split(",").filter(name => name.trim()).length;
const names = new Map(Array.from(
  definitions.matchAll(/const\s+char\s+(\w+)\s*\[\s*\]\s+PROGMEM\s*=\s*"([^"]+)";/g),
  ([, key, name]) => [key, name],
));

function tables(text) {
  const arrays = new Map();
  for (const [, key, body] of text.matchAll(/const\s+(?:unsigned\s+char|uint8_t)\s+(\w+)\s*\[\s*\]\s+PROGMEM\s*=\s*\{([^}]*)\}/g)) {
    const values = body.trim().replace(/,$/, "").split(",").map(value => {
      // One of the original tables contains the C long literal 1l.
      if (!/^\s*\d+[lL]?\s*$/.test(value)) throw Error(`Unexpected value in ${key}: ${value}`);
      return parseInt(value, 10);
    });
    arrays.set(key, values);
  }
  return arrays;
}

const patterns = tables(definitions);
const registry = source("ardustim.ino").split("wheels Wheels[MAX_WHEELS] = {")[1].split("};")[0];
const wheels = Array.from(registry.matchAll(/\{\s*(\w+),\s*(\w+),\s*[\d.]+,\s*(\d+),\s*(360|720)\s*\}/g),
  ([, label, table, slots, degrees]) => {
    const name = names.get(label);
    const states = patterns.get(table);
    if (!name || states?.length !== Number(slots) || states.some(mask => mask > 7)) {
      throw Error(`Invalid firmware wheel ${table}`);
    }
    return { name, degrees: Number(degrees), states };
  });
if (!count || wheels.length !== count) throw Error(`Parsed ${wheels.length} of ${count} wheel entries`);

const waves = tables(source("globals.h"));
const compression = Object.fromEntries([90, 120, 180].map(span => {
  const values = waves.get(`sin_100_${span}`);
  if (values?.length !== span) throw Error(`Missing compression table for ${span} degrees`);
  return [span, values];
}));
const examples = Object.fromEntries(["60-2", "36-1"].map(name => [
  name, readFileSync(`../ardustim/examples/${name}.stim`, "utf8").replaceAll("\r\n", "\n"),
]));

mkdirSync("src", { recursive: true });
writeFileSync("src/generated.ts", Object.entries({ wheels, compression, examples })
  .map(([key, data]) => `export const ${key} = ${JSON.stringify(data)};\n`).join(""));
console.log(`Loaded ${wheels.length} firmware patterns and ${Object.keys(examples).length} examples.`);
