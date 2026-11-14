import { Worker, isMainThread } from "node:worker_threads";
import os from "node:os";
const secs = Number(process.argv[2] || 15);
if (isMainThread) { const n = os.availableParallelism(); console.log("burning", n, "threads for", secs, "s"); for (let i = 0; i < n; i++) new Worker(new URL(import.meta.url), { argv: [String(secs)] }); }
else { const end = Date.now() + secs * 1000; let x = 0; while (Date.now() < end) x += Math.sqrt(x + 1); }
