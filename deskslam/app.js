"use strict";
const $ = (id) => document.getElementById(id);
async function loadReplay() {
  try {
    const response = await fetch("replay.json");
    if (!response.ok) throw Error("HTTP " + response.status);
    return await response.json();
  } catch (error) {
    $("loading").querySelector("p").textContent = "Could not load the map. Reload to try again.";
    throw error;
  }
}
const D = await loadReplay();
const N = D.times.length,
  end = N - 1,
  duration = D.times[end],
  loops = D.events.filter((e) => e.kind === "loop");
const odom = D.events.filter((e) => e.kind === "odom"),
  scores = D.metrics.evaluation;
const palette = {
  slam: "#61efc0",
  odom: "#ffad61",
  local: "#879eff",
  ref: "#f4f6fa",
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
  dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((x, i) => x - b[i]);
const decimals = (x) => Number(x).toFixed(2);
const press = (id, val) => $(id).setAttribute("aria-pressed", String(val));
const shown = (id) => $(id).getAttribute("aria-pressed") === "true";
const ctx = (id) => $(id).getContext("2d");
function raw(s) {
  const str = atob(s),
    array = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) array[i] = str.charCodeAt(i);
  return array;
}
function fit(canvas) {
  const dpr = Math.min(window.devicePixelRatio, 2);
  const w = Math.round(canvas.clientWidth * dpr),
    h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return dpr;
}
const gl = $("cloud").getContext("webgl2", {
  alpha: true,
  antialias: false,
  preserveDrawingBuffer: true,
});
let program;
function setup() {
  if (!gl) {
    $("notice").hidden = false;
    return;
  }
  program = gl.createProgram();
  function shader(type, text) {
    let s = gl.createShader(type);
    gl.shaderSource(s, "#version 300 es\n" + text);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
  }
  shader(
    gl.VERTEX_SHADER,
    `
 layout(location=0) in vec3 position;
 layout(location=1) in vec3 rgb;
 uniform vec3 right,up,forward,center;
 uniform vec2 factor;
 uniform float size;
 uniform bool heightColor;
 out vec3 color;
 void main(){
   vec3 p=position*.001-center;
   float depth=dot(p,forward);
   gl_Position=vec4(vec2(dot(p,right),dot(p,up))*factor,depth*.13,1.);
   gl_PointSize=size;
   vec3 cold=vec3(.22,.31,.66),mid=vec3(.15,.85,.75),warm=vec3(1.,.70,.31);
   float h=position.z*.001;
   vec3 ramp=mix(mix(cold,mid,smoothstep(-.6,.08,h)),warm,smoothstep(.08,.48,h));
   color=(heightColor?ramp*(.5+rgb*.56):rgb*1.01+.018)*(1.-.035*depth);
 }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `
 precision mediump float;
 in vec3 color;
 out vec4 fragment;
 void main(){
  vec2 p=gl_PointCoord-.5;
  if(dot(p,p)>.25)discard;
  fragment=vec4(color,1.);
 }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  function load(loc, type, data, norm) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.vertexAttribPointer(loc, 3, type, norm, 0, 0);
    gl.enableVertexAttribArray(loc);
  }
  load(0, gl.SHORT, new Int16Array(raw(D.points).buffer), false);
  load(1, gl.UNSIGNED_BYTE, raw(D.colors), true);
  delete D.points;
  delete D.colors;
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
}
let yaw = 0.55,
  pitch = 0.49,
  zoom = 1,
  focus = [0.12, -0.12, 0.095],
  height = false;
let frame = end,
  playhead = duration,
  playing = false,
  rate = 1,
  mode = "rgb",
  selected = -1;
function grid(c, project) {
  c.lineWidth = 1;
  for (let n = -12; n <= 12; n++) {
    c.strokeStyle = n % 2 ? "#23313c62" : "#2a394581";
    for (let swap of [false, true]) {
      let a = [n / 4, -3, -0.76],
        b = [n / 4, 3, -0.76];
      if (swap) {
        a = [-3, n / 4, -0.76];
        b = [3, n / 4, -0.76];
      }
      c.beginPath();
      c.moveTo(...project(a));
      c.lineTo(...project(b));
      c.stroke();
    }
  }
}
function map() {
  if (!gl) return;
  const w = $("overlay").clientWidth,
    h = $("overlay").clientHeight;
  const dpr = fit($("cloud"));
  fit($("overlay"));
  fit($("floor"));
  const cr = Math.cos(yaw),
    sr = Math.sin(yaw),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  const right = [cr, sr, 0],
    up = [-sr * sp, cr * sp, cp],
    forward = [-sr * cp, cr * cp, -sp];
  const scale = Math.min(w / 3.45, h / 2.65) * zoom;
  const project = (point) => {
    let p = sub(point, focus);
    return [w / 2 + dot(p, right) * scale, h / 2 - dot(p, up) * scale];
  };
  function clear(id) {
    let c = ctx(id);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    return c;
  }
  const floor = clear("floor");
  grid(floor, project);
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const loc = (k) => gl.getUniformLocation(program, k);
  for (let [key, value] of Object.entries({
    right,
    up,
    forward,
    center: focus,
  }))
    gl.uniform3fv(loc(key), value);
  gl.uniform2f(loc("factor"), (2 * scale) / w, (2 * scale) / h);
  gl.uniform1f(loc("size"), Math.max(1.45, scale * 0.0105) * dpr);
  gl.uniform1i(loc("heightColor"), height);
  gl.drawArrays(gl.POINTS, 0, D.ends[frame]);
  const c = clear("overlay");
  c.lineJoin = "round";
  c.lineCap = "round";
  function path(points) {
    c.beginPath();
    let start = true;
    for (const p of points) {
      if (p[0] === null) {
        start = true;
        continue;
      }
      if (start) c.moveTo(...project(p));
      else c.lineTo(...project(p));
      start = false;
    }
  }
  for (let key of ["ref", "odom", "slam"]) {
    if (!shown(key)) continue;
    path(D[key].slice(0, frame + 1));
    c.setLineDash(key === "odom" ? [6, 6] : key === "ref" ? [2, 5] : []);
    c.strokeStyle = "#081018a8";
    c.lineWidth = 5;
    c.stroke();
    c.strokeStyle = palette[key];
    c.lineWidth = key === "slam" ? 2.8 : 2.1;
    c.stroke();
  }
  c.setLineDash([]);
  let origin = D.slam[frame],
    p = project(origin),
    [a, b, z] = D.axes[frame];
  let corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, y]) =>
    origin.map((v, i) => v + 0.21 * z[i] + 0.125 * x * a[i] + 0.094 * y * b[i]),
  );
  c.lineWidth = 1.6;
  c.strokeStyle = palette.slam;
  c.fillStyle = "#54eabb38";
  path([...corners, corners[0]]);
  c.fill();
  c.stroke();
  for (const corner of corners) {
    path([origin, corner]);
    c.stroke();
  }
  c.fillStyle = "#071211";
  c.strokeStyle = "#62ffd0";
  c.lineWidth = 2.6;
  c.beginPath();
  c.arc(...p, 5, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  let loop = loops.filter((l) => l.j <= frame && frame - l.j < 3).at(-1);
  if (loop) {
    let q = project(D.slam[loop.i]);
    c.strokeStyle = "#fff";
    c.lineWidth = 1.6;
    c.setLineDash([3, 4]);
    path([D.slam[loop.i], origin]);
    c.stroke();
    c.setLineDash([]);
    c.beginPath();
    c.arc(...q, 5, 0, 7);
    c.stroke();
  }
  if (w > 550) {
    let len = scale * (zoom < 1.8 ? 0.5 : 0.2),
      x = w - 32 - len,
      y = h - 71;
    c.strokeStyle = "#b8c5cd";
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x, y - 4);
    c.lineTo(x, y);
    c.lineTo(x + len, y);
    c.lineTo(x + len, y - 4);
    c.stroke();
    c.textAlign = "center";
    c.font = "12px monospace";
    c.fillStyle = "#c9d4dd";
    c.fillText(zoom < 1.8 ? "0.5 m" : "0.2 m", x + len / 2, y - 7);
  }
}
const images = { rgb: [], depth: [] };
function getImage(key, i) {
  let img = images[key][i];
  if (!img) {
    img = new Image();
    img.src = D[key][i];
    images[key][i] = img;
  }
  return img;
}
async function sensor(index) {
  const key = mode,
    img = getImage(key, index);
  if (!img.complete) await img.decode();
  if (index !== frame || mode !== key) return;
  const c = ctx("camera");
  c.drawImage(img, 0, 0, 640, 480);
  let e = odom[index - 1];
  if (e && key === "rgb") {
    c.lineWidth = 1.8;
    for (let [, , x, y] of e.matches.slice(0, 48)) {
      c.fillStyle = "#172f2fb0";
      c.fillRect(x - 4, y - 4, 8, 8);
      c.fillStyle = palette.slam;
      c.fillRect(x - 2.5, y - 2.5, 5, 5);
    }
  }
}
function chart() {
  const chart = $("chart"),
    dpr = fit(chart),
    c = ctx("chart"),
    w = chart.clientWidth,
    h = chart.clientHeight;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  const max =
    5 * Math.ceil(Math.max(...D.odomErr, ...D.localErr, ...D.slamErr) / 5);
  const X = (i) => 24 + ((w - 28) * D.times[i]) / duration,
    Y = (e) => 8 + (1 - e / max) * (h - 16);
  c.font = "10px monospace";
  c.fillStyle = "#93a6b7";
  c.textAlign = "right";
  for (let i = 0; i <= 3; i++) {
    let y = Y((max * i) / 3);
    c.fillText(Math.round((max * i) / 3), 17, y + 3);
    c.fillStyle = "#273542";
    c.fillRect(24, y, w - 24, 1);
    c.fillStyle = "#93a6b7";
  }
  for (let key of ["odom", "local", "slam"]) {
    c.strokeStyle = palette[key];
    c.lineWidth = key === "slam" ? 2 : 1.35;
    c.beginPath();
    let last = false;
    D[key + "Err"].forEach((e, i) => {
      if (e == null) {
        last = false;
        return;
      }
      if (last) c.lineTo(X(i), Y(e));
      else c.moveTo(X(i), Y(e));
      last = true;
    });
    c.stroke();
  }
  c.fillStyle = "#d7e7f281";
  c.fillRect(X(frame) - 0.5, 2, 1, h - 4);
  if (D.slamErr[frame] !== null) {
    c.beginPath();
    c.arc(X(frame), Y(D.slamErr[frame]), 3.5, 0, Math.PI * 2);
    c.fillStyle = palette.slam;
    c.fill();
  }
}
async function inspectLoop(which) {
  if (!loops.length) return;
  selected = (which + loops.length) % loops.length;
  const e = loops[selected],
    j = e.j;
  $("pairTitle").textContent =
    "Loop " + String(selected + 1).padStart(2, "0") + "  /  " + loops.length;
  $("pairStats").textContent =
    e.n + " inliers  ·  " + decimals(e.px) + " px median";
  $("pairError").textContent =
    decimals(D.times[e.j] - D.times[e.i]) + " s apart";
  const a = getImage("rgb", e.i),
    b = getImage("rgb", j);
  await Promise.all([a.decode(), b.decode()]);
  if (loops[selected] !== e) return;
  const c = ctx("pair");
  c.canvas.width = 1320;
  c.canvas.height = 554;
  c.fillStyle = "#b9c9d6";
  c.font = "20px monospace";
  for (let [img, x, k] of [
    [a, 0, e.i],
    [b, 680, e.j],
  ]) {
    c.drawImage(img, x, 46, 640, 480);
    c.fillText(
      "FRAME " +
        String(k + 1).padStart(3, "0") +
        "   /   " +
        decimals(D.times[k]) +
        " s",
      x,
      27,
    );
  }
  const lines = e.matches.slice().sort((a, b) => a[1] - b[1]);
  let sampled = lines.filter((_, i) => i % Math.ceil(lines.length / 19) === 0);
  for (let [x, y, u, v] of sampled) {
    c.beginPath();
    c.moveTo(x, y + 46);
    c.lineTo(u + 680, v + 46);
    c.strokeStyle = "#35ffbfb0";
    c.lineWidth = 1.8;
    c.stroke();
    for (let [cx, cy] of [
      [x, y + 46],
      [u + 680, v + 46],
    ]) {
      c.beginPath();
      c.arc(cx, cy, 5, 0, Math.PI * 2);
      c.fillStyle = "#6affce";
      c.fill();
      c.strokeStyle = "#103c33";
      c.stroke();
    }
  }
}
function setPanel(open) {
  $("inspectPane").hidden = !open;
  press("inspect", open);
  press("scene", !open);
}
function showLoop(index) {
  if (!loops.length) return;
  pause();
  setPanel(true);
  const which = (index + loops.length) % loops.length;
  seek(loops[which].j, false);
  return inspectLoop(which);
}
const nearest = (t, arr) =>
  arr.reduce(
    (best, n, i) => (Math.abs(t - n) < Math.abs(t - arr[best]) ? i : best),
    0,
  );
async function render() {
  const e = odom[frame - 1];
  $("pointCount").innerHTML =
    D.ends[frame].toLocaleString("en-US") + " <small>points</small>";
  $("frame").textContent =
    "FRAME " + String(frame + 1).padStart(3, "0") + " / " + N;
  $("nin").textContent = e ? e.n : "—";
  $("px").innerHTML = (e ? decimals(e.px) : "—") + " <small>px</small>";
  $("loops").textContent = loops.filter((l) => l.j <= frame).length;
  $("time").innerHTML =
    decimals(D.times[frame]) + " <span>/ " + decimals(duration) + " s</span>";
  $("seek").value = frame;
  $("seek").style.background =
    "linear-gradient(to right,#61efc0 " +
    (frame / end) * 100 +
    "%,#3b4754 " +
    (frame / end) * 100 +
    "%)";
  if ($("inspectPane").hidden) map();
  chart();
  await sensor(frame);
}
function seek(i, back = true) {
  if (back) setPanel(false);
  frame = clamp(Math.round(i), 0, end);
  playhead = D.times[frame];
  return render();
}
function icon() {
  $("play").innerHTML =
    '<svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor"><path d="' +
    (playing ? "M5 3h3v14H5zM12 3h3v14h-3z" : "M5 2l13 8-13 8z") +
    '"/></svg>';
  $("play").setAttribute("aria-label", playing ? "Pause" : "Play");
}
let request, last;
function pause() {
  playing = false;
  cancelAnimationFrame(request);
  icon();
}
function tick(now) {
  if (!playing) return;
  playhead += Math.min(0.25, (now - last) / 1000) * rate;
  last = now;
  let k = nearest(playhead, D.times);
  if (k !== frame) {
    frame = k;
    render();
  }
  if (playhead >= duration) {
    pause();
    return;
  }
  request = requestAnimationFrame(tick);
}
function toggle() {
  if (playing) {
    pause();
    return;
  }
  setPanel(false);
  if (frame === end) seek(0);
  else render();
  playing = true;
  last = performance.now();
  icon();
  request = requestAnimationFrame(tick);
}
$("seek").max = end;
$("seek").oninput = (e) => {
  pause();
  seek(+e.target.value);
};
$("play").onclick = toggle;
$("speed").onclick = () => {
  rate = rate === 2 ? 0.5 : rate * 2;
  $("speed").textContent = rate + "×";
};
$("jump").onclick = () => {
  pause();
  seek((loops.find((e) => e.j > frame) || loops[0]).j);
};
$("scene").onclick = () => {
  setPanel(false);
  render();
};
$("inspect").onclick = () =>
  showLoop(
    nearest(
      frame,
      loops.map((x) => x.j),
    ),
  );
$("next").onclick = () => showLoop(selected + 1);
$("prev").onclick = () => showLoop(selected - 1);
if (!loops.length) {
  $("inspect").disabled = true;
  $("jump").disabled = true;
}
for (let e of loops) {
  let b = document.createElement("b");
  b.style.left = (e.j / end) * 100 + "%";
  $("marks").append(b);
}
for (let name of ["rgb", "depth"])
  $(name).onclick = () => {
    press(mode, false);
    mode = name;
    press(mode, true);
    sensor(frame);
  };
for (let key of ["odom", "slam", "ref"])
  $(key).onclick = () => {
    press(key, !shown(key));
    map();
  };
$("chart").onclick = (e) => {
  pause();
  seek(
    nearest(
      (duration * (e.offsetX - 24)) / ($("chart").clientWidth - 28),
      D.times,
    ),
  );
};
$("reset").onclick = () => {
  yaw = 0.55;
  pitch = 0.49;
  zoom = 1;
  map();
};
$("top").onclick = () => {
  yaw = 0;
  pitch = Math.PI / 2;
  zoom = 1;
  map();
};
$("color").onclick = () => {
  height = !height;
  $("color").textContent = height ? "Height" : "RGB";
  map();
};
let drag = null;
$("overlay").onpointerdown = (e) => {
  drag = [e.clientX, e.clientY, yaw, pitch];
  $("overlay").setPointerCapture(e.pointerId);
};
$("overlay").onpointermove = (e) => {
  if (drag) {
    yaw = drag[2] + (e.clientX - drag[0]) * 0.007;
    pitch = clamp(drag[3] + (e.clientY - drag[1]) * 0.006, -0.2, Math.PI / 2);
    map();
  }
};
$("overlay").onlostpointercapture = () => (drag = null);
$("overlay").onwheel = (e) => {
  e.preventDefault();
  zoom = clamp(zoom * Math.exp(-e.deltaY * 0.0014), 0.48, 3.2);
  map();
};
document.onkeydown = (e) => {
  if (e.key === "Escape") $("scene").click();
  if (e.code === "Space" && e.target.tagName !== "BUTTON") {
    e.preventDefault();
    toggle();
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    pause();
    let d = e.key === "ArrowLeft" ? -1 : 1;
    if (shown("inspect")) showLoop(selected + d);
    else seek(frame + d);
  }
};
$("seq").textContent = D.metrics.sequence.replace(
  "rgbd_dataset_freiburg1_",
  "fr1 / ",
);
for (const [name, id] of [
  ["odom", "od"],
  ["local", "lo"],
  ["slam", "sl"],
])
  $(id).textContent = decimals(scores[name].ate_rmse_m * 100) + " cm";
window.onresize = () => render();
setup();
icon();
window.ready = render();
$("loading").hidden = true;
