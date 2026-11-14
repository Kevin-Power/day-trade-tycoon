// One probe: rAF/s, setTimeout(0)/s and MessageChannel/s in an idle page.
import { createRequire } from "node:module";
const require = createRequire("C:/Users/kevin/Documents/ChatGPT/當沖大富翁/package.json");
const pw = require("playwright");
const [engine = "webkit", mode = "headless", ...extra] = process.argv.slice(2);
const opts = { headless: mode !== "headed" };
if (engine === "chrome") opts.channel = "chrome";
if (extra.length) opts.args = extra;
const b = await pw[engine === "chrome" ? "chromium" : engine].launch(opts);
const p = await b.newPage();
await p.setContent("<p>probe</p>");
const r = await p.evaluate(async () => {
  const count = (kick) => new Promise((res) => { let n = 0; const s = performance.now(); const step = () => { n++; if (performance.now() - s < 1000) kick(step); else res(n); }; kick(step); });
  const raf = await count((f) => requestAnimationFrame(f));
  const st = await count((f) => setTimeout(f, 0));
  const ch = new MessageChannel(); let cb; ch.port1.onmessage = () => cb();
  const mc = await count((f) => { cb = f; ch.port2.postMessage(0); });
  return { raf, st, mc, vis: document.visibilityState, hasFocus: document.hasFocus() };
});
console.log(new Date().toISOString().slice(11, 19), engine, mode, extra.join(" "), JSON.stringify(r));
await b.close();
