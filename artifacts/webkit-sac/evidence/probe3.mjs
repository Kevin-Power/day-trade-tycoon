// Probe with timings; optional executablePath (argv[2]).
import { createRequire } from "node:module";
const require = createRequire("C:/Users/kevin/Documents/ChatGPT/當沖大富翁/package.json");
const { webkit } = require("playwright");
const exe = process.argv[2];
const t0 = Date.now();
const b = await webkit.launch(exe ? { executablePath: exe } : {});
const t1 = Date.now();
const p = await b.newPage();
await p.setContent("<p>probe</p><canvas id=c width=50 height=50></canvas>");
const t2 = Date.now();
const r = await p.evaluate(async () => {
  const count = (kick) => new Promise((res) => { let n = 0; const s = performance.now(); const step = () => { n++; if (performance.now() - s < 1000) kick(step); else res(n); }; kick(step); });
  const firstNow = performance.now();
  const raf = await count((f) => requestAnimationFrame(f));
  const st = await count((f) => setTimeout(f, 0));
  let decode = "ok";
  try { const c = document.getElementById("c"); c.getContext("2d").fillRect(0, 0, 10, 10); const img = new Image(); img.src = c.toDataURL("image/png"); await img.decode(); } catch (e) { decode = e.name + ": " + e.message; }
  return { firstNow: Math.round(firstNow), raf, st, decode };
});
console.log(exe ? "copy-without-GPU-process" : "installed", `launch ${t1 - t0} ms, newPage+setContent ${t2 - t1} ms`, JSON.stringify(r));
await b.close();
