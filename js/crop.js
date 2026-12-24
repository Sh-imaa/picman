// Full-screen crop. The result is fractions of the picture, so cropping can be redone later.

const $ = id => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const MIN = 0.05;

// Moves one part of the frame. sx and sy say which side is held: -1, 0 or 1.
// ratio is width / height measured in fractions, or 0 for any shape.
export function dragFrame(f, sx, sy, dx, dy, ratio) {
  if (!sx && !sy) return { ...f, x: clamp(f.x + dx, 0, 1 - f.w), y: clamp(f.y + dy, 0, 1 - f.h) };
  const ax = sx < 0 ? f.x + f.w : f.x, ay = sy < 0 ? f.y + f.h : f.y; // the side that stays put
  const maxW = sx < 0 ? ax : 1 - ax, maxH = sy < 0 ? ay : 1 - ay;
  let w = sx ? clamp(f.w + sx * dx, MIN, maxW) : f.w;
  let h = sy ? clamp(f.h + sy * dy, MIN, maxH) : f.h;
  if (ratio) {
    w = Math.min(Math.max(w, h * ratio), maxW, maxH * ratio);
    h = w / ratio;
  }
  return { x: sx < 0 ? ax - w : ax, y: sy < 0 ? ay - h : ay, w, h };
}

export function frameFor(f, ratio) {
  const w = Math.min(1, ratio), h = w / ratio;
  return { x: clamp(f.x + f.w / 2 - w / 2, 0, 1 - w), y: clamp(f.y + f.h / 2 - h / 2, 0, 1 - h), w, h };
}

const dialog = $('crop'), stage = $('crop-stage'), canvas = $('crop-canvas');
let img, frame, ratio = 0, at, held = null, finish;

export function askCrop(picture, start, title, action) {
  img = picture;
  frame = { ...start };
  $('crop-title').textContent = title;
  $('crop-ok').textContent = action;
  setRatio('0', true);
  dialog.showModal();
  draw();
  return new Promise(ok => { finish = ok; });
}

const close = result => { finish?.(result); finish = null; held = null; if (dialog.open) dialog.close(); };
$('crop-ok').onclick = () => close(frame);
$('crop-cancel').onclick = () => close(null);
dialog.addEventListener('close', () => close(null));
$('crop-reset').onclick = () => { frame = { x: 0, y: 0, w: 1, h: 1 }; setRatio('0', true); draw(); };

function setRatio(value, keep) {
  const [a, b = 1] = value.split(':').map(Number);
  ratio = a ? (a / b) * (img.height / img.width) : 0;
  for (const el of $('crop-ratios').children) el.setAttribute('aria-pressed', String(el.dataset.v === value));
  if (ratio && !keep) frame = frameFor(frame, ratio);
}
for (const el of $('crop-ratios').children) el.onclick = () => { setRatio(el.dataset.v); draw(); };

function draw() {
  if (!dialog.open || !stage.clientWidth) return;
  const dpr = Math.min(3, devicePixelRatio || 1), W = stage.clientWidth, H = stage.clientHeight, pad = 26;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const k = Math.min((W - 2 * pad) / img.width, (H - 2 * pad) / img.height);
  at = { x: (W - img.width * k) / 2, y: (H - img.height * k) / 2, w: img.width * k, h: img.height * k };
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.drawImage(img, at.x, at.y, at.w, at.h);
  const r = { x: at.x + frame.x * at.w, y: at.y + frame.y * at.h, w: frame.w * at.w, h: frame.h * at.h };
  ctx.fillStyle = 'rgba(10,12,28,.66)';
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.fill('evenodd');
  ctx.strokeStyle = 'rgba(255,255,255,.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const t of [1 / 3, 2 / 3]) {
    ctx.moveTo(r.x + r.w * t, r.y); ctx.lineTo(r.x + r.w * t, r.y + r.h);
    ctx.moveTo(r.x, r.y + r.h * t); ctx.lineTo(r.x + r.w, r.y + r.h * t);
  }
  ctx.stroke();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.lineWidth = 5;
  ctx.lineCap = ctx.lineJoin = 'round';
  const arm = Math.min(20, r.w / 3, r.h / 3);
  for (const sx of [0, 1]) for (const sy of [0, 1]) {
    const x = r.x + sx * r.w, y = r.y + sy * r.h;
    ctx.beginPath();
    ctx.moveTo(x + (sx ? -arm : arm), y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + (sy ? -arm : arm));
    ctx.stroke();
  }
}
new ResizeObserver(draw).observe(stage);

// Which side a touch holds along one axis: near the start, near the end, or neither.
function side(p, a, len) {
  const reach = Math.min(28, len / 3);
  if (p < a - 28 || p > a + len + 28) return null;
  return p < a + reach ? -1 : p > a + len - reach ? 1 : 0;
}
canvas.addEventListener('pointerdown', e => {
  if (held) return;
  const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
  let sx = side(x, at.x + frame.x * at.w, frame.w * at.w), sy = side(y, at.y + frame.y * at.h, frame.h * at.h);
  if (sx === null || sy === null) return;
  if (ratio && !(sx && sy)) sx = sy = 0; // a fixed shape resizes from its corners only
  held = { id: e.pointerId, x: e.clientX, y: e.clientY, sx, sy, was: frame };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (held?.id !== e.pointerId) return;
  frame = dragFrame(held.was, held.sx, held.sy, (e.clientX - held.x) / at.w, (e.clientY - held.y) / at.h, ratio);
  draw();
});
for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, e => { if (held?.id === e.pointerId) held = null; });
