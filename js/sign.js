// The artist's signature: set up once, then placed on any picture with one tap.
//
// A "mark" is the signature itself. It is kept as pen strokes or as typed text, not
// as an image, so it has no background, stays sharp at any size and takes any colour.
// It is trimmed to its ink: w and h are the ink's size, with the longer one equal to 1.
//   { strokes: [[x, y, x, y, ...], ...], pen, w, h }  or  { text, font, w, h }
//
// A "sign" is a mark placed on a picture: { mark, cx, cy, size, color }.
// cx and cy are the centre, as fractions of the picture. size is the mark's longer side,
// as a fraction of the picture's longer side. So the same sign fits a preview and a
// full-size picture, and a saved project keeps its own copy of the mark.
//
// To sign a canvas:
//   const mark = await getMark();              // asks for a signature the first time
//   if (mark) {
//     const sign = placeMark(mark, canvas);    // bottom right, in black or white
//     await loadFonts();                       // before drawing a picture to keep
//     drawSign(canvas.getContext('2d'), sign, canvas.width, canvas.height);
//   }
// signControls and signDrag add colour, size, moving and removing.

import { FONTS, fontCSS, loadFonts, boxRect, WHOLE } from './collage.js';
export { loadFonts };

const $ = id => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const KEY = 'picman.signature';
const PEN = 4.5; // line width while drawing, in screen pixels
export const SIZE = [0.05, 1]; // smallest and largest size of a sign

// ---- The one signature kept on this device ----

export function savedMark() {
  try { return cleanMark(JSON.parse(localStorage.getItem(KEY))); } catch { return null; }
}
// Returns false if the phone refused to store it.
export function keepMark(mark) {
  try { localStorage.setItem(KEY, JSON.stringify(mark)); return true; } catch { return false; }
}

// The saved signature, or the setup dialog if there is none. null if cancelled.
export const getMark = async () => savedMark() || askMark();

// ---- Checking data from a file. Anything damaged becomes null. ----

export function cleanMark(m) {
  const side = v => Number.isFinite(v) && v > 0 && v <= 1;
  if (!m || !side(m.w) || !side(m.h)) return null;
  if (typeof m.text === 'string') {
    const text = m.text.slice(0, 60);
    return text.trim() && Object.hasOwn(FONTS, m.font) ? { text, font: m.font, w: m.w, h: m.h } : null;
  }
  const ok = Array.isArray(m.strokes) && m.strokes.length && side(m.pen)
    && m.strokes.every(s => Array.isArray(s) && s.length >= 2 && s.length % 2 === 0 && s.every(Number.isFinite));
  return ok ? { strokes: m.strokes.map(s => s.map(v => clamp(v, 0, 1))), pen: m.pen, w: m.w, h: m.h } : null;
}

export function cleanSign(s) {
  const mark = cleanMark(s?.mark), num = (v, lo, hi, d) => (Number.isFinite(v) ? clamp(v, lo, hi) : d);
  return mark && { mark, cx: num(s.cx, 0, 1, 0.5), cy: num(s.cy, 0, 1, 0.5), size: num(s.size, ...SIZE, 0.25),
    color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#111111' };
}

// ---- Placing ----

// Same units as the boxes in collage.js, so boxRect gives its place in pixels.
export const signBox = s => ({ cx: s.cx, cy: s.cy, w: s.mark.w * s.size, h: s.mark.h * s.size });

// Changes the sign, if needed, so that all of it is on a W by H picture.
export function keepInside(s, W, H) {
  const L = Math.max(W, H);
  s.size = Math.min(s.size, W / L / s.mark.w, H / L / s.mark.h);
  const { w, h } = signBox(s), x = (w * L) / W / 2, y = (h * L) / H / 2;
  s.cx = clamp(s.cx, x, 1 - x);
  s.cy = clamp(s.cy, y, 1 - y);
  return s;
}

// A new sign at the bottom right of what is on the canvas, in black or white,
// whichever shows up better there. within is the part of the picture that will be kept.
export function placeMark(mark, canvas, within = WHOLE) {
  const { width: W, height: H } = canvas, L = Math.max(W, H);
  const short = Math.min(within.w * W, within.h * H) / L, gap = 0.045 * short;
  const size = clamp(Math.min((0.3 * short) / mark.w, (0.13 * short) / mark.h), ...SIZE);
  const s = keepInside({
    mark, size, color: '#111111',
    cx: within.x + within.w - ((gap + (mark.w * size) / 2) * L) / W,
    cy: within.y + within.h - ((gap + (mark.h * size) / 2) * L) / H,
  }, W, H);
  const r = boxRect(signBox(s), W, H), c = document.createElement('canvas');
  c.width = c.height = 16;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, 16, 16);
  const px = ctx.getImageData(0, 0, 16, 16).data;
  let light = 0;
  for (let i = 0; i < px.length; i += 4) light += (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 256;
  if (light < 115) s.color = '#ffffff';
  return s;
}

// The same sign with another mark, about as big as before.
export function swapMark(s, mark, W, H) {
  const size = clamp(s.size * Math.sqrt((s.mark.w * s.mark.h) / (mark.w * mark.h)), ...SIZE);
  return keepInside({ ...s, mark, size }, W, H);
}

// When the picture changes shape, a sign near an edge stays as far from that edge.
export function reshape(s, [w1, h1], [w2, h2]) {
  const move = (c, from, to) => (c > 0.6 ? 1 - ((1 - c) * from) / to : c < 0.4 ? (c * from) / to : c);
  return keepInside({ ...s, cx: move(s.cx, w1, w2), cy: move(s.cy, h1, h2) }, w2, h2);
}

// ---- Drawing ----

// Midpoint curves turn the recorded points into a smooth line.
function strokePath(ctx, s) {
  const n = s.length;
  ctx.beginPath();
  ctx.moveTo(s[0], s[1]);
  for (let i = 2; i < n - 2; i += 2) ctx.quadraticCurveTo(s[i], s[i + 1], (s[i] + s[i + 2]) / 2, (s[i + 1] + s[i + 3]) / 2);
  ctx.lineTo(s[n - 2], s[n - 1]);
  ctx.stroke();
}

function drawStrokes(ctx, strokes, pen) {
  ctx.lineWidth = pen;
  ctx.lineCap = ctx.lineJoin = 'round';
  strokes.forEach(s => strokePath(ctx, s));
}

// Sets the font and measures the ink at 100 px. left and up lead from its corner to the text origin.
function inkOf(ctx, { text, font }) {
  ctx.font = fontCSS(font, 100);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.direction = /[\u0590-\u08ff]/.test(text) ? 'rtl' : 'ltr';
  const m = ctx.measureText(text);
  return { left: m.actualBoundingBoxLeft, up: m.actualBoundingBoxAscent,
    w: m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent };
}

// Draws a sign on a W by H picture. Does nothing if s is null.
export function drawSign(ctx, s, W, H) {
  if (!s) return;
  const { mark } = s, r = boxRect(signBox(s), W, H), k = s.size * Math.max(W, H);
  ctx.save();
  ctx.translate(r.x, r.y);
  ctx.fillStyle = ctx.strokeStyle = s.color;
  if (mark.strokes) {
    ctx.scale(k, k);
    drawStrokes(ctx, mark.strokes, mark.pen);
  } else {
    const ink = inkOf(ctx, mark), t = r.w / (ink.w || 1);
    ctx.scale(t, t);
    ctx.fillText(mark.text, ink.left, ink.up);
  }
  ctx.restore();
}

// ---- Setup dialog ----

const dialog = $('sign'), pad = $('sign-pad'), field = $('sign-text');
let tab = 'draw', font = 'hand', strokes = [], pen = null, stylus = false, finish;

// Opens the setup dialog and stores the result on the device. null if cancelled.
export function askMark() {
  const old = savedMark();
  strokes = [];
  pen = null;
  stylus = false;
  field.value = old?.text || '';
  font = old?.font || 'hand';
  tab = old?.text ? 'type' : 'draw';
  dialog.showModal();
  update();
  return new Promise(ok => { finish = ok; });
}

const close = mark => { finish?.(mark); finish = null; if (dialog.open) dialog.close(); };
$('sign-cancel').onclick = () => close(null);
dialog.addEventListener('close', () => close(null));
$('sign-ok').onclick = async () => {
  if (tab === 'type') await loadFonts();
  const mark = tab === 'type' ? typedMark() : drawnMark();
  if (!mark || !dialog.open) return;
  keepMark(mark);
  close(mark);
};
$('sign-clear').onclick = () => {
  if (tab === 'type') { field.value = ''; field.focus(); } else strokes = [];
  update();
};
for (const b of $('sign-tabs').children) b.onclick = () => { tab = b.dataset.v; update(); };
field.oninput = () => update();
field.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && !$('sign-ok').disabled) $('sign-ok').click(); };

for (const key in FONTS) {
  const b = document.createElement('button');
  b.className = 'font';
  b.dataset.v = key;
  b.textContent = FONTS[key][0];
  b.style.font = fontCSS(key, 20);
  b.onclick = () => { font = key; update(); };
  $('sign-fonts').append(b);
}

function update() {
  const typing = tab === 'type', empty = typing ? !field.value.trim() : !strokes.length;
  for (const b of $('sign-tabs').children) b.setAttribute('aria-pressed', String(b.dataset.v === tab));
  for (const b of $('sign-fonts').children) b.setAttribute('aria-pressed', String(b.dataset.v === font));
  $('sign-draw').classList.toggle('off', typing);
  $('sign-type').classList.toggle('off', !typing);
  $('sign-hint').hidden = strokes.length > 0;
  field.style.font = fontCSS(font, 34);
  $('sign-ok').disabled = $('sign-clear').disabled = empty;
  drawPad();
}

function drawPad() {
  const dpr = Math.min(3, devicePixelRatio || 1), ctx = pad.getContext('2d');
  pad.width = Math.round(pad.clientWidth * dpr);
  pad.height = Math.round(pad.clientHeight * dpr);
  ctx.scale(dpr, dpr);
  ctx.strokeStyle = getComputedStyle(pad).color;
  drawStrokes(ctx, strokes, PEN);
}
new ResizeObserver(drawPad).observe(pad);

const round = v => Math.round(v * 1e4) / 1e4;

function drawnMark() {
  if (!strokes.length) return null;
  const all = [0, 1].map(axis => strokes.flatMap(s => s.filter((_, i) => i % 2 === axis)));
  const [x, y] = all.map(list => list.reduce((a, b) => Math.min(a, b)) - PEN / 2);
  const [w, h] = all.map((list, i) => list.reduce((a, b) => Math.max(a, b)) + PEN / 2 - [x, y][i]), L = Math.max(w, h);
  return { strokes: strokes.map(s => s.map((v, i) => round((v - (i % 2 ? y : x)) / L))), pen: round(PEN / L), w: round(w / L), h: round(h / L) };
}

function typedMark() {
  const text = field.value.trim(), ink = inkOf(document.createElement('canvas').getContext('2d'), { text, font });
  const L = Math.max(ink.w, ink.h);
  return cleanMark({ text, font, w: round(ink.w / L), h: round(ink.h / L) });
}

function addPoint(e, stroke) {
  const b = pad.getBoundingClientRect(), x = clamp(e.clientX - b.left, 0, b.width), y = clamp(e.clientY - b.top, 0, b.height);
  const n = stroke.length;
  // Points very close together only record the shake of the hand.
  if (!n || Math.hypot(x - stroke[n - 2], y - stroke[n - 1]) >= 2) stroke.push(x, y);
}
pad.addEventListener('pointerdown', e => {
  if (e.button) return;
  if (e.pointerType === 'pen') {
    if (!stylus && pen) strokes.pop(); // the palm landed before the stylus
    if (!stylus) pen = null;
    stylus = true;
  } else if (stylus && e.pointerType === 'touch') return;
  if (pen) return;
  pen = { id: e.pointerId, stroke: [] };
  addPoint(e, pen.stroke);
  strokes.push(pen.stroke);
  pad.setPointerCapture(e.pointerId);
  update();
});
pad.addEventListener('pointermove', e => {
  if (pen?.id !== e.pointerId) return;
  const steps = e.getCoalescedEvents?.() || [];
  for (const step of steps.length ? steps : [e]) addPoint(step, pen.stroke);
  drawPad();
});
for (const type of ['pointerup', 'pointercancel']) pad.addEventListener(type, e => { if (pen?.id === e.pointerId) pen = null; });

// ---- Changing a sign that is on a picture ----

// A panel sheet with colour, size, Change, Remove and Done.
// colours is a list of [name, '#rrggbb']. on has: set(change), change(), remove(), done().
// Returns { el, show(sign) }; call show whenever the sign changes.
export function signControls(colours, on) {
  const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });
  const el = make('div', 'sheet'), row = make('div', 'row swatches'), box = make('div', 'scroll', { role: 'group', ariaLabel: 'Signature colour' });
  for (const [name, colour] of colours) {
    const b = make('button', 'swatch', { ariaLabel: name, onclick: () => on.set({ color: colour }) });
    b.style.background = colour;
    box.append(b);
  }
  const custom = make('input', '', { type: 'color', ariaLabel: 'Signature colour', oninput: () => on.set({ color: custom.value }) });
  row.append(box, custom);
  const slider = make('label', 'slider'), size = make('input', '', { type: 'range', min: SIZE[0] * 1000, max: SIZE[1] * 1000 });
  size.oninput = () => on.set({ size: size.value / 1000 });
  slider.append(make('span', '', { textContent: 'Size' }), size);
  const actions = make('div', 'row actions');
  for (const [icon, name, run] of [['edit', 'Change', on.change], ['trash', 'Remove', on.remove], ['check', 'Done', on.done]]) {
    const b = make('button', name === 'Done' ? 'primary' : 'tool', { onclick: () => run() });
    b.innerHTML = `<svg class="i" aria-hidden="true"><use href="#i-${icon}"/></svg><span>${name}</span>`;
    if (name === 'Change') b.ariaLabel = 'Change signature';
    if (name === 'Remove') b.ariaLabel = 'Remove signature';
    actions.append(b);
  }
  el.append(row, slider, actions);
  return {
    el,
    show(s) {
      custom.value = s.color;
      size.value = s.size * 1000;
      [...box.children].forEach((b, i) => b.setAttribute('aria-pressed', String(colours[i][1] === s.color)));
    },
  };
}

// The selection frame sits a little outside the ink, so it does not hide a small signature.
// px is the number of canvas pixels per screen pixel.
export const frameOf = (r, px) => ({ x: r.x - 7 * px, y: r.y - 7 * px, w: r.w + 14 * px, h: r.h + 14 * px });

// Lets a finger select, move and resize the sign on a canvas that shows one picture.
// The canvas may be fitted in its element with object-fit: contain.
// on has: get() -> sign or null, selected() -> boolean, select(boolean), moved().
// Returns drawFrame(), which draws the selection frame; call it after drawing the picture.
export function signDrag(canvas, on) {
  let drag = null;
  // Canvas pixels per screen pixel, and where the picture starts in the element.
  const view = () => {
    const b = canvas.getBoundingClientRect(), k = Math.max(canvas.width / b.width, canvas.height / b.height);
    return { k, x: b.left + (b.width - canvas.width / k) / 2, y: b.top + (b.height - canvas.height / k) / 2 };
  };
  const rect = () => boxRect(signBox(on.get()), canvas.width, canvas.height);
  // Kept inside the picture so they can always be reached.
  const corners = ({ x, y, w, h }, k) => [[0, 0], [1, 0], [0, 1], [1, 1]].map(([sx, sy]) => ({ sx, sy,
    x: clamp(x + sx * w, 9 * k, canvas.width - 9 * k), y: clamp(y + sy * h, 9 * k, canvas.height - 9 * k) }));

  canvas.addEventListener('pointerdown', e => {
    if (drag || e.button) return;
    const s = on.get();
    if (!s) return;
    const v = view(), x = (e.clientX - v.x) * v.k, y = (e.clientY - v.y) * v.k, r = rect();
    const near = corners(frameOf(r, v.k), v.k).map(c => ({ ...c, d: Math.hypot(c.x - x, c.y - y) })).sort((a, b) => a.d - b.d)[0];
    // On a small signature the middle must still be free for dragging.
    const corner = on.selected() && near.d < v.k * Math.max(14, Math.min(24, Math.min(r.w, r.h) / v.k / 3)) ? near : null;
    const m = 10 * v.k, hit = x > r.x - m && x < r.x + r.w + m && y > r.y - m && y < r.y + r.h + m;
    if (!corner && !hit) return on.selected() && on.select(false);
    drag = { id: e.pointerId, x, y, r, corner, was: { ...s } };
    canvas.setPointerCapture(e.pointerId);
    if (!on.selected()) on.select(true);
  });
  canvas.addEventListener('pointermove', e => {
    const s = on.get();
    if (drag?.id !== e.pointerId || !s) return;
    const { width: W, height: H } = canvas, { r, corner, was } = drag, v = view();
    const dx = (e.clientX - v.x) * v.k - drag.x, dy = (e.clientY - v.y) * v.k - drag.y;
    if (corner) {
      const vx = (corner.sx * 2 - 1) * r.w, vy = (corner.sy * 2 - 1) * r.h; // from the corner that stays put
      s.size = clamp(was.size * (1 + (dx * vx + dy * vy) / (vx * vx + vy * vy)), ...SIZE);
      const grow = s.size / was.size - 1;
      s.cx = was.cx + (vx * grow) / 2 / W;
      s.cy = was.cy + (vy * grow) / 2 / H;
    } else {
      s.cx = was.cx + dx / W;
      s.cy = was.cy + dy / H;
    }
    keepInside(s, W, H);
    on.moved();
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, e => { if (drag?.id === e.pointerId) drag = null; });

  return () => {
    if (!on.get() || !on.selected()) return;
    const ctx = canvas.getContext('2d'), { k } = view(), r = frameOf(rect(), k);
    if (!Number.isFinite(k)) return; // not on screen
    for (const [colour, width] of [['#ffffff', 5], ['#2447e6', 2.5]]) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width * k;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
    ctx.fillStyle = '#ffffff';
    for (const c of corners(r, k)) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, 7 * k, 0, 7);
      ctx.fill();
      ctx.stroke();
    }
  };
}
