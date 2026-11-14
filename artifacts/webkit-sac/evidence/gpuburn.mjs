// Loads the iGPU: headless Chrome on the hardware GPU drawing a heavy WebGL2 shader every frame for N seconds.
import { createRequire } from "node:module";
const require = createRequire("C:/Users/kevin/Documents/ChatGPT/當沖大富翁/package.json");
const { chromium } = require("playwright");
const secs = Number(process.argv[2] || 30), iters = Number(process.argv[3] || 400);
const b = await chromium.launch({ channel: "chrome", args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11", "--enable-unsafe-swiftshader=false"] });
const p = await b.newPage();
await p.setContent(`<canvas id=c width=2048 height=2048></canvas>`);
const info = await p.evaluate(async ([iters, secs]) => {
  const gl = document.getElementById("c").getContext("webgl2");
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "?";
  const vs = `#version 300 es
  in vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;
  const fs = `#version 300 es
  precision highp float; out vec4 o; uniform float t;
  void main(){ vec2 u = gl_FragCoord.xy/2048.; float a = t; for (int i=0;i<${iters};i++){ a = sin(a*1.0001+u.x)*cos(a+u.y)+fract(a*3.1); } o = vec4(a,u,1.); }`;
  const sh = (ty, s) => { const x = gl.createShader(ty); gl.shaderSource(x, s); gl.compileShader(x); return x; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); gl.useProgram(pr);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const tl = gl.getUniformLocation(pr, "t");
  let frames = 0; const end = performance.now() + secs * 1000;
  await new Promise((res) => { (function f(){ gl.uniform1f(tl, performance.now()); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4)); frames++; if (performance.now() < end) setTimeout(f, 0); else res(); })(); });
  return { renderer, frames };
}, [iters, secs]);
console.log("gpuburn", JSON.stringify(info));
await b.close();
