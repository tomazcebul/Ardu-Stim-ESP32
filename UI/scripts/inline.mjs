// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const read = path => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const entry = read(".parcel-out/index.html");
const style = entry.match(/<link rel=stylesheet href=([\w.-]+\.css)>/);
const module = entry.match(/<script type=module src=([\w.-]+\.js)><\/script>/);
if (!style || !module) throw Error("Expected a single Parcel stylesheet and module.");
const css = read(`.parcel-out/${style[1]}`);
const js = read(`.parcel-out/${module[1]}`);
if (/<link\b|<script [^>]*src=/.test(entry.replace(style[0], "").replace(module[0], ""))
  || /@import|url\(/.test(css) || /<\/script/i.test(js)) {
  throw Error("Unexpected external or non-inlineable resource in the offline build.");
}

// Keep the source and dependency notices in the portable file, outside the interface.
const copyright = read("../ardustim/ardustim/wheel_defs.h").match(/copyright [^\n]+/i)[0];
const notices = [
  `Ardu-Stim pattern data: ${copyright.trim()}\nGPL-3.0-or-later\n${read("../LICENSE")}`,
  ...["react", "react-dom", "scheduler", "lucide-react", "@radix-ui/react-switch", "tailwindcss"]
    .map(name => `${name.startsWith("@radix-ui/") ? "Radix UI" : name}\n${read(`node_modules/${name}/LICENSE`)}`),
].join("\n");
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const html = entry
  .replace("<meta charset=utf-8>", `$&<meta http-equiv="Content-Security-Policy" content="${policy}">`)
  .replace(style[0], () => `<style>${css}</style>`)
  .replace(module[0], () => `<script type="module">${js}</script>`);
if (!html.includes(policy)) throw Error("Missing offline content security policy.");
mkdirSync("dist", { recursive: true });
writeFileSync("dist/Ardu-Stim.html", `${html}<script type="text/plain" id="licenses">${notices}</script>\n`);
console.log("Ready: dist/Ardu-Stim.html");
