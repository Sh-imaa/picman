import * as N from './notan.js';
import * as C from './collage.js';
import * as store from './store.js';
import { askCrop } from './crop.js';
import * as S from './sign.js';
import { setupStudy } from './study.js';

const $ = id => document.getElementById(id);
const FULL = 2400;     // longest side kept and exported, in pixels
const PREVIEW = 1000;  // longest side while editing, so sliders stay quick
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
const press = (el, on) => el.setAttribute('aria-pressed', String(!!on));
const memo = {
  get: k => { try { return localStorage.getItem('picman.' + k); } catch { return null; } },
  set: (k, v) => { try { v ? localStorage.setItem('picman.' + k, v) : localStorage.removeItem('picman.' + k); } catch {} },
};

// ---- Messages ----

let toastTimer;
$('toast-text').onclick = () => { $('toast').hidden = true; };
function toast(text, action, onAction) {
  $('toast-text').textContent = text;
  $('toast-action').hidden = !action;
  $('toast-action').textContent = action || '';
  $('toast-action').onclick = () => { $('toast').hidden = true; onAction(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  if (!action) toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

// Runs one slow job at a time and turns failures into a readable message.
let busy = false;
async function job(failText, work) {
  if (busy) return;
  busy = true;
  try { await work(); }
  catch (e) {
    console.error(e);
    toast(e?.name === 'QuotaExceededError' ? 'Storage is full. Delete some saved work and try again.' : failText);
  } finally { busy = false; }
}

// ---- Images ----

const toBlob = (canvas, type, q) => new Promise((ok, fail) =>
  canvas.toBlob(b => (b ? ok(b) : fail(new Error('encode failed'))), type, q));

async function toCanvas(blob, max) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}

const importPhoto = async file => toBlob(await toCanvas(file, FULL), 'image/jpeg', 0.92);

// The part of a photo inside a crop. The photo itself stays whole, so a crop can be changed later.
async function photoPart(blob, crop, max) {
  if (!crop || (crop.w === 1 && crop.h === 1)) return toCanvas(blob, max);
  const src = await toCanvas(blob, FULL), w = src.width * crop.w, h = src.height * crop.h, k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, crop.x * src.width, crop.y * src.height, w, h, 0, 0, c.width, c.height);
  return c;
}
async function thumbOf(canvas) {
  const k = 360 / Math.max(canvas.width, canvas.height), t = document.createElement('canvas');
  t.width = Math.max(1, Math.round(canvas.width * k));
  t.height = Math.max(1, Math.round(canvas.height * k));
  t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height);
  return toBlob(t, 'image/jpeg', 0.8);
}

// ---- Getting files out ----

const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

async function deliver(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  // On iPhone only the share sheet can reach the Photos app. Elsewhere, download.
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); }
    catch (e) {
      if (e.name === 'NotAllowedError') toast('Your file is ready.', 'Save it', () => deliver(blob, name));
      else if (e.name !== 'AbortError') throw e;
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast('Saved to Downloads.');
}

const stamp = () => {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

// ---- Saving as you go ----

const notan = { p: null, blob: null, src: null, map: null, small: null, shape: null, hist: null, fresh: new Map(), original: false, signing: false };
const collage = { p: null, img: new Map(), blobs: new Map(), fresh: new Map(), sel: null, swapping: false, guides: null, tab: 'layout' };
const editors = { notan, collage };
const timers = {};
let queue = Promise.resolve();
const lastThumb = new Map();

function changed(type) {
  clearTimeout(timers[type]);
  timers[type] = setTimeout(() => save(type), 600);
}

function save(type) {
  clearTimeout(timers[type]);
  timers[type] = null;
  const ed = editors[type];
  if (!ed.p) return queue;
  ed.p.updated = Date.now();
  const copy = structuredClone(ed.p), fresh = ed.fresh;
  const picture = ed.picture ? ed.picture() : type === 'notan' ? paintedNotan() : renderCollage(copy, 360, (img => t => img.get(t.photo))(collage.img));
  queue = queue.then(async () => {
    const photos = [...fresh];
    // Making a thumbnail can take a second. Store the work first, with the last
    // thumbnail, so nothing is lost if the phone closes the app right away.
    if (lastThumb.has(copy.id)) await store.put({ ...copy, thumb: lastThumb.get(copy.id) }, photos);
    copy.thumb = await thumbOf(await picture);
    await store.put(copy, photos);
    lastThumb.set(copy.id, copy.thumb);
    photos.forEach(([id]) => fresh.delete(id));
    memo.set(type, copy.id);
  }).catch(e => {
    console.error(e);
    toast(e?.name === 'QuotaExceededError' ? 'Storage is full. Delete some saved work.' : 'Could not save on this phone. Private browsing can cause this.');
  });
  return queue;
}

const flush = () => { for (const t in editors) if (timers[t]) save(t); return queue; };
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

// ---- Notan ----

const INKS = [
  ['Black', '#000000', '#ffffff'], ['Sumi', '#26221e', '#f0e7d6'], ['Indigo', '#1b2a49', '#e9eef4'],
  ['Sepia', '#432818', '#f3dfc1'], ['Pine', '#16352c', '#e6e6cf'], ['Plum', '#451a34', '#f5dfe0'],
];
const cutInputs = [...$('n-cuts').querySelectorAll('input')];

for (const [name, dark, light] of INKS) {
  const b = document.createElement('button');
  b.className = 'swatch';
  b.ariaLabel = name;
  b.style.background = `linear-gradient(90deg, ${dark} 50%, ${light} 50%)`;
  b.onclick = () => setNotan({ dark, light });
  $('n-inks').append(b);
}

async function openNotan(p, blob, isNew) {
  const src = await photoPart(blob, p.crop, PREVIEW);
  await flush();
  Object.assign(notan, { p, blob, src, original: false, signing: false, fresh: new Map(isNew ? [[p.photo, blob]] : []) });
  smoothNotan();
  memo.set('notan', p.id);
  $('n-empty').hidden = true;
  $('n-editor').hidden = false;
  drawNotan();
}

// The slow part, needed again only when the photo or its crop changes.
function smoothNotan() {
  const { p, src } = notan, { width: w, height: h } = src;
  notan.map = N.smooth(N.toGray(src, p), w, h, p);
  notan.small = N.isOld(p) || Math.max(w, h) < 700 ? notan.map : N.half(notan.map);
  notan.hist = N.histogram(notan.map);
  if (p.auto) p.cuts = N.autoCuts(notan.hist, p);
  shapeNotan();
}

// "quick" is for while a finger is on a slider: half size, so phones keep up.
function shapeNotan(quick) {
  notan.shape = N.shapes(quick ? notan.small : notan.map, notan.p);
}

function setNotan(change, quick) {
  const { p } = notan, old = N.isOld(p);
  Object.assign(p, change);
  if (change.auto) p.cuts = N.autoCuts(notan.hist, p);
  // Moving Detail brings work from before that slider to the new look.
  if (old && 'detail' in change) { p.auto = true; smoothNotan(); }
  else if ('detail' in change || 'cuts' in change || change.auto) shapeNotan(quick);
  notan.original = false;
  drawNotan();
  changed('notan');
}

function paintedNotan() {
  const c = document.createElement('canvas');
  N.paint(c, notan.shape, notan.p);
  S.drawSign(c.getContext('2d'), notan.p.sign, c.width, c.height);
  return c;
}

function drawNotan() {
  const { p, src } = notan;
  if (!p) return;
  const canvas = $('n-canvas');
  if (notan.original) {
    canvas.width = src.width;
    canvas.height = src.height;
    canvas.getContext('2d').drawImage(src, 0, 0);
  } else {
    N.paint(canvas, notan.shape, p);
    S.drawSign(canvas.getContext('2d'), p.sign, canvas.width, canvas.height);
    drawSignFrame();
  }
  $('n-main').classList.toggle('off', notan.signing);
  notanSign.el.classList.toggle('off', !notan.signing);
  if (p.sign) notanSign.show(p.sign);

  cutInputs.forEach((el, i) => {
    el.hidden = i >= p.cuts.length;
    if (!el.hidden) el.value = p.cuts[i];
  });
  for (const b of $('n-tones').children) press(b, +b.dataset.v === p.tones);
  press($('n-auto'), p.auto);
  press($('n-invert'), p.invert);
  press($('n-original'), notan.original);
  $('n-detail').value = p.detail ?? 100 - p.simplify;
  $('n-dark').value = p.dark;
  $('n-light').value = p.light;
  [...$('n-inks').children].forEach((b, i) => press(b, INKS[i][1] === p.dark && INKS[i][2] === p.light));
  drawHistogram();
}

// Bars show how much of the photo has each brightness, in the tone it will become.
function drawHistogram() {
  const c = $('n-hist'), dpr = devicePixelRatio || 1;
  const w = c.width = Math.round(c.clientWidth * dpr), h = c.height = Math.round(c.clientHeight * dpr);
  if (!w || !notan.p) return;
  const ctx = c.getContext('2d'), pad = 16 * dpr, step = (w - 2 * pad) / 256;
  const top = Math.sqrt(Math.max(...notan.hist)), colours = N.palette(notan.p);
  notan.hist.forEach((n, v) => {
    const bar = (Math.sqrt(n) / top) * (h - 6 * dpr);
    ctx.fillStyle = `rgb(${colours[v]})`;
    ctx.fillRect(pad + v * step, h - bar, step + 0.6, bar);
  });
}
new ResizeObserver(() => drawHistogram()).observe($('n-hist'));

cutInputs.forEach((el, i) => el.addEventListener('input', () => {
  const cuts = [...notan.p.cuts], GAP = 6;
  const lo = i ? cuts[i - 1] + GAP : 1, hi = i < cuts.length - 1 ? cuts[i + 1] - GAP : 255;
  cuts[i] = Math.max(lo, Math.min(hi, +el.value));
  setNotan({ cuts, auto: false }, true);
}));
$('n-cuts').onchange = () => setNotan({ cuts: notan.p.cuts });
for (const b of $('n-tones').children) b.onclick = () => setNotan({ tones: +b.dataset.v, auto: true });
$('n-auto').onclick = () => setNotan({ auto: true });
$('n-invert').onclick = () => setNotan({ invert: !notan.p.invert });
$('n-detail').oninput = e => setNotan({ detail: +e.target.value }, true);
$('n-detail').onchange = e => setNotan({ detail: +e.target.value });
$('n-dark').oninput = e => setNotan({ dark: e.target.value });
$('n-light').oninput = e => setNotan({ light: e.target.value });
$('n-original').onclick = () => { notan.original = !notan.original; drawNotan(); };
$('n-first').onclick = $('n-new').onclick = () => $('f-notan').click();

async function fullNotan(sign) {
  const p = structuredClone(notan.p), { shape } = notan, c = document.createElement('canvas');
  if (N.isOld(p)) {
    const src = await photoPart(notan.blob, p.crop, FULL), { width: w, height: h } = src;
    N.paint(c, N.shapes(N.smooth(N.toGray(src, p), w, h, p), p), p);
  } else {
    // The very shapes on screen, drawn larger.
    const k = Math.min(FULL / PREVIEW, FULL / Math.max(shape.w, shape.h));
    N.paint(c, shape, p, Math.round(shape.w * k), Math.round(shape.h * k));
  }
  await S.loadFonts();
  S.drawSign(c.getContext('2d'), sign, c.width, c.height);
  return toBlob(c, 'image/png');
}

pick('f-notan', ([file]) => job('Could not open that photo.', async () => {
  const blob = await importPhoto(file), old = notan.p;
  const { tones, detail, dark, light } = old && !N.isOld(old) ? old : { tones: 2, detail: 50, dark: INKS[0][1], light: INKS[0][2] };
  await openNotan({
    id: newId(), type: 'notan', photo: newId(), tones, cuts: [], auto: true, detail, invert: false, dark, light, crop: { ...C.WHOLE }, sign: null,
  }, blob, true);
  save('notan');
  navigator.storage?.persist?.();
}));

$('n-crop').onclick = () => job('Could not crop the photo.', async () => {
  const { p, blob, src } = notan, crop = await askCrop(await toCanvas(blob, PREVIEW), p.crop || C.WHOLE, 'Crop photo', 'Crop');
  if (!crop) return;
  const next = await photoPart(blob, crop, PREVIEW);
  if (p.sign) p.sign = S.reshape(p.sign, [src.width, src.height], [next.width, next.height]);
  Object.assign(notan, { src: next, original: false });
  p.crop = crop;
  smoothNotan();
  setNotan({});
});

$('n-save').onclick = () => job('Could not make the picture.', async () =>
  deliver(await fullNotan(notan.p.sign), `notan-${stamp()}.png`));

$('n-collage').onclick = () => job('Could not add it to the collage.', async () => {
  if (collage.p?.tiles.length >= C.MAX_TILES) return toast(`The collage is full (${C.MAX_TILES} photos).`);
  await addTiles([await fullNotan()]); // unsigned, so the collage is signed only once
  show('collage');
});

// ---- Collage ----

function swatches(box, list, onPick) {
  for (const [name, colour] of list) {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.ariaLabel = name;
    b.style.background = colour;
    b.onclick = () => onPick(colour);
    box.append(b);
  }
}
const BGS = [['White', '#ffffff'], ['Black', '#111111'], ['Grey', '#8a8a8a'], ['Yellow', '#ffc02e'], ['Rose', '#ff6f91'], ['Blue', '#2447e6'], ['Pine', '#16352c']];
swatches($('c-bgs'), BGS, bg => setCollage({ bg }));
swatches($('w-colors'), BGS, color => setText({ color }));

const canvas = $('c-canvas');
const ctx2d = canvas.getContext('2d');
const previewOf = tile => collage.img.get(tile.photo);

// The selection is null, { kind: 'tile' | 'text', i } or { kind: 'sign' }.
const item = (sel = collage.sel) => sel && (sel.kind === 'sign' ? collage.p.sign : collage.p[sel.kind === 'text' ? 'texts' : 'tiles'][sel.i]);
const loose = sel => !!sel && (sel.kind !== 'tile' || collage.p.mode === 'free');
const rectOf = (sel, W = canvas.width, H = canvas.height) => (sel.kind !== 'tile'
  ? C.boxRect(sel.kind === 'sign' ? S.signBox(item(sel)) : C.textBox(ctx2d, item(sel)), W, H) : C.tileRect(collage.p, sel.i, W, H));

// A photo placed freely shows all of itself, as large as fits in the given place.
function looseBox(tile, img, r, W, H) {
  const w = img.width * tile.crop.w, h = img.height * tile.crop.h, k = Math.min(r.w / w, r.h / h);
  return C.rectBox({ x: r.x + (r.w - w * k) / 2, y: r.y + (r.h - h * k) / 2, w: w * k, h: h * k }, W, H);
}

let startMode = 'free'; // chosen on the empty screen, before the photos
async function addTiles(blobs) {
  const ready = [], isNew = !collage.p;
  for (const blob of blobs) ready.push([newId(), blob, await toCanvas(blob, PREVIEW)]);
  if (!collage.p) {
    collage.fresh = new Map();
    collage.p = { id: newId(), type: 'collage', mode: 'grid', layout: 0, shape: '1:1', gap: 25, round: 0, bg: '#ffffff', out: { ...C.WHOLE }, tiles: [], texts: [], sign: null };
  }
  const { p } = collage;
  ready.forEach(([photo, blob, img], i) => {
    keep(photo, blob, img);
    const long = 0.5 / Math.max(img.width, img.height), shift = ((p.tiles.length % 5) - 2) * 0.06;
    p.tiles.push({
      photo, zoom: 1, cx: 0.5, cy: 0.5, crop: { ...C.WHOLE },
      box: p.mode === 'free' ? { cx: 0.5 + shift, cy: 0.5 + shift, w: img.width * long, h: img.height * long } : null,
    });
  });
  p.layout = 0;
  if (isNew) setMode(startMode);
  select(null);
  save('collage');
}

function keep(id, blob, img) {
  collage.blobs.set(id, blob);
  collage.img.set(id, img);
  collage.fresh.set(id, blob);
}

async function openCollage(saved) {
  const p = store.clean(saved), img = new Map(), blobs = new Map();
  for (const { photo } of p.tiles) {
    blobs.set(photo, await store.photo(photo));
    img.set(photo, await toCanvas(blobs.get(photo), PREVIEW));
  }
  await flush();
  Object.assign(collage, { p, img, blobs, fresh: new Map() });
  memo.set('collage', p.id);
  select(null);
}

function closeCollage() {
  Object.assign(collage, { p: null, img: new Map(), blobs: new Map(), fresh: new Map() });
  memo.set('collage', null);
  select(null);
}

function setCollage(change) {
  Object.assign(collage.p, change);
  drawCollage();
  changed('collage');
}
function setText(change) {
  Object.assign(item(), change);
  setCollage({});
}

function select(sel) {
  Object.assign(collage, { sel, swapping: false, guides: null });
  drawCollage();
}

function setMode(mode) {
  const { p } = collage;
  if (mode === p.mode) return;
  if (mode === 'free') {
    const [W, H] = C.sizeFor(p.shape, 1000);
    const start = p.tiles.map((_, i) => C.tileRect(p, i, W, H));
    p.tiles.forEach((t, i) => {
      const img = previewOf(t);
      if (t.box) { // back to where it was, in case it was cropped since
        t.box.h = (t.box.w * img.height * t.crop.h) / (img.width * t.crop.w);
        return;
      }
      // Start near its place in the grid, but with the whole photo showing.
      t.box = looseBox(t, img, start[i], W, H);
      Object.assign(t, { zoom: 1, cx: 0.5, cy: 0.5 });
    });
  }
  setCollage({ mode });
}

function drawCollage() {
  const { p, sel } = collage;
  $('c-empty').hidden = !!p;
  $('c-editor').hidden = !p;
  if (!p) return;

  const stage = $('c-stage'), dpr = Math.min(3, devicePixelRatio || 1);
  const [aw, ah] = C.sizeFor(p.shape, 1000);
  const k = Math.min((stage.clientWidth - 28) / aw, (stage.clientHeight - 28) / ah);
  if (k > 0) {
    const w = Math.round(aw * k), h = Math.round(ah * k), W = Math.round(w * dpr), H = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    C.drawAll(ctx2d, p, W, H, previewOf);
    S.drawSign(ctx2d, p.sign, W, H);
    if (sel) drawSelection(dpr);
    if (collage.guides) drawGuides(dpr);
  }
  drawControls();
}

// Corner handles, kept inside the picture so they can always be reached.
function handles(r, dpr) {
  const m = 9 * dpr, out = [];
  for (const sx of [0, 1]) for (const sy of [0, 1]) {
    out.push({
      sx, sy,
      x: Math.min(canvas.width - m, Math.max(m, r.x + sx * r.w)),
      y: Math.min(canvas.height - m, Math.max(m, r.y + sy * r.h)),
    });
  }
  return out;
}

// Where the selection frame and its handles go.
const frameFor = (sel, dpr) => (sel.kind === 'sign' ? S.frameOf(rectOf(sel), dpr) : rectOf(sel));

function drawSelection(dpr) {
  const r = frameFor(collage.sel, dpr), free = loose(collage.sel), inset = free ? 0 : 3 * dpr;
  for (const [colour, width] of [['#ffffff', 5], ['#2447e6', 2.5]]) {
    ctx2d.strokeStyle = colour;
    ctx2d.lineWidth = width * dpr;
    ctx2d.strokeRect(r.x + inset, r.y + inset, r.w - 2 * inset, r.h - 2 * inset);
  }
  if (!free) return;
  for (const c of handles(r, dpr)) {
    ctx2d.beginPath();
    ctx2d.arc(c.x, c.y, 7 * dpr, 0, 7);
    ctx2d.fillStyle = '#ffffff';
    ctx2d.fill();
    ctx2d.stroke();
  }
}

function drawGuides(dpr) {
  const { width: W, height: H } = canvas, [xs, ys] = collage.guides;
  for (const [colour, width] of [['#ffffff', 4], ['#ff2f6d', 2]]) {
    ctx2d.fillStyle = colour;
    const t = width * dpr, inside = (v, max) => Math.min(max - t, Math.max(0, v - t / 2));
    for (const x of xs) ctx2d.fillRect(inside(x, W), 0, t, H);
    for (const y of ys) ctx2d.fillRect(0, inside(y, H), W, t);
  }
}

function drawControls() {
  const { p, sel, swapping, tab } = collage, free = p.mode === 'free', it = item();
  const off = (id, hide) => $(id).classList.toggle('off', hide);
  off('c-main', !!sel);
  off('c-tile', sel?.kind !== 'tile');
  off('c-words', sel?.kind !== 'text');
  collageSign.el.classList.toggle('off', sel?.kind !== 'sign');
  if (p.sign) collageSign.show(p.sign);

  for (const b of $('c-tabs').children) press(b, b.dataset.v === tab);
  for (const el of document.querySelectorAll('[data-tab]')) el.classList.toggle('off', el.dataset.tab !== tab || !!sel);
  for (const b of $('c-mode').children) press(b, b.dataset.v === p.mode);
  $('c-layouts').hidden = free;
  $('c-free-hint').hidden = !free;
  $('c-add').disabled = p.tiles.length >= C.MAX_TILES;
  for (const b of $('c-shape').children) press(b, b.dataset.v === p.shape);
  $('c-gap').value = p.gap;
  $('c-gap').disabled = free;
  $('c-round').value = p.round;
  $('c-bg').value = p.bg;
  [...$('c-bgs').children].forEach((b, i) => press(b, BGS[i][1] === p.bg));
  drawLayouts();

  if (sel?.kind === 'tile') {
    const z = $('t-zoom');
    [z.min, z.max] = free ? [6, 150] : [100, 500];
    z.value = (free ? it.box.w : it.zoom) * 100;
    $('t-zoom-name').textContent = free ? 'Size' : 'Zoom';
    $('c-hint').textContent = swapping ? 'Now tap the photo to swap with.'
      : free ? 'Drag to place it. Pull a corner to resize.' : 'Drag to move the photo in its frame.';
    $('t-swap').hidden = free;
    $('t-front').hidden = $('t-back').hidden = !free;
    press($('t-swap'), swapping);
    $('t-swap').disabled = p.tiles.length < 2;
    $('t-front').disabled = sel.i === p.tiles.length - 1;
    $('t-back').disabled = sel.i === 0;
  }
  if (sel?.kind === 'text') {
    $('w-size').value = it.size * 1000;
    $('w-color').value = it.color;
    press($('w-label'), it.label);
    [...$('w-colors').children].forEach((b, i) => press(b, BGS[i][1] === it.color));
    for (const b of $('w-fonts').children) press(b, b.dataset.v === it.font);
  }
}

let layoutsFor = 0;
function drawLayouts() {
  const { p } = collage, box = $('c-layouts');
  if (layoutsFor !== p.tiles.length) {
    layoutsFor = p.tiles.length;
    box.replaceChildren(...C.layouts(layoutsFor).map((cells, i) => {
      const b = document.createElement('button'), ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 36 36');
      for (const c of cells) {
        const r = document.createElementNS(ns, 'rect');
        const at = { x: c.x * 36 + 1, y: c.y * 36 + 1, width: c.w * 36 - 2, height: c.h * 36 - 2, rx: 2 };
        for (const key in at) r.setAttribute(key, at[key]);
        svg.append(r);
      }
      b.className = 'layout';
      b.ariaLabel = `Layout ${i + 1}`;
      b.append(svg);
      b.onclick = () => {
        collage.p.tiles.forEach(t => { t.box = null; }); // Free will start from this layout
        setCollage({ layout: i });
      };
      return b;
    }));
    box.scrollLeft = 0;
  }
  [...box.children].forEach((b, i) => press(b, i === p.layout));
}
new ResizeObserver(() => drawCollage()).observe($('c-stage'));

// ---- Touch: one finger moves, a corner resizes, two fingers zoom ----

const fingers = new Map();
let drag = null;
const at = e => {
  const b = canvas.getBoundingClientRect();
  return { x: (e.clientX - b.left) * (canvas.width / b.width), y: (e.clientY - b.top) * (canvas.height / b.height) };
};
const spread = () => {
  const [a, b] = [...fingers.values()];
  return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { ...a, d: 0 };
};
const within = (pt, r, m = 0) => pt.x >= r.x - m && pt.x <= r.x + r.w + m && pt.y >= r.y - m && pt.y <= r.y + r.h + m;

// Topmost thing under the finger: signature and text first, then photos from front to back.
function hitTest(pt) {
  const { p } = collage, slack = 8 * (devicePixelRatio || 1);
  if (p.sign && within(pt, rectOf({ kind: 'sign' }), slack)) return { kind: 'sign' };
  for (let i = p.texts.length - 1; i >= 0; i--) if (within(pt, rectOf({ kind: 'text', i }), slack)) return { kind: 'text', i };
  for (let i = p.tiles.length - 1; i >= 0; i--) if (within(pt, rectOf({ kind: 'tile', i }))) return { kind: 'tile', i };
  return null;
}

// Remember where things were, so snapping never makes an item drift from the finger.
function beginDrag(corner = null) {
  const { sel, p } = collage, others = [];
  if (loose(sel)) {
    for (const kind of ['tile', 'text']) p[kind + 's'].forEach((_, i) => {
      if (kind !== sel.kind || i !== sel.i) others.push(rectOf({ kind, i }));
    });
  }
  drag = { from: spread(), rect: rectOf(sel), was: structuredClone(item()), corner, lines: C.targets(others, canvas.width, canvas.height) };
}

// Place the selected loose item: centre in canvas pixels, scaled k times its size at the start.
function place(x, y, k) {
  const it = item(), box = collage.sel.kind === 'tile' ? it.box : it;
  box.cx = Math.min(1, Math.max(0, x / canvas.width));
  box.cy = Math.min(1, Math.max(0, y / canvas.height));
  if (collage.sel.kind !== 'tile') it.size = drag.was.size * k;
  else { box.w = drag.was.box.w * k; box.h = drag.was.box.h * k; }
  if (collage.sel.kind === 'sign') S.keepInside(it, canvas.width, canvas.height);
}
function limitScale(k) {
  const [size, lo, hi] = collage.sel.kind === 'sign' ? [drag.was.size, ...S.SIZE] : collage.sel.kind === 'text' ? [drag.was.size, 0.015, 0.6] : [drag.was.box.w, 0.06, 1.5];
  return Math.min(hi / size, Math.max(lo / size, k));
}

function dragLoose() {
  const now = spread(), { from, rect: r, corner, lines } = drag, reach = 7 * (devicePixelRatio || 1);
  const dx = now.x - from.x, dy = now.y - from.y;
  if (corner) {
    const a = { x: r.x + (1 - corner.sx) * r.w, y: r.y + (1 - corner.sy) * r.h };
    const c = { x: r.x + corner.sx * r.w, y: r.y + corner.sy * r.h };
    const vx = c.x - a.x, vy = c.y - a.y;
    const raw = ((vx + dx) * vx + (vy + dy) * vy) / (vx * vx + vy * vy);
    const k = limitScale(C.snapScale(a, c, Math.max(0.01, raw), lines, reach));
    place(a.x + (vx * k) / 2, a.y + (vy * k) / 2, k);
  } else {
    const k = from.d ? limitScale(now.d / from.d) : 1;
    const moved = { x: r.x + r.w / 2 + dx - (r.w * k) / 2, y: r.y + r.h / 2 + dy - (r.h * k) / 2, w: r.w * k, h: r.h * k };
    const [sx, sy] = from.d ? [0, 0] : C.snapMove(moved, lines, reach);
    place(moved.x + moved.w / 2 + sx, moved.y + moved.h / 2 + sy, k);
  }
  collage.guides = C.guidesFor(rectOf(collage.sel), lines);
}

canvas.addEventListener('pointerdown', e => {
  if (fingers.size >= 2) return;
  const pt = at(e);
  let corner = null;
  if (!fingers.size) {
    const { sel, p } = collage, dpr = devicePixelRatio || 1;
    if (loose(sel)) {
      const near = handles(frameFor(sel, dpr), dpr).map(c => ({ ...c, d: Math.hypot(c.x - pt.x, c.y - pt.y) })).sort((a, b) => a.d - b.d)[0];
      // On small items the middle must still be free for dragging.
      const r = rectOf(sel);
      if (near.d < Math.max(14 * dpr, Math.min(24 * dpr, Math.min(r.w, r.h) / 3))) corner = near;
    }
    if (!corner) {
      const hit = hitTest(pt);
      if (collage.swapping && hit?.kind === 'tile') {
        const t = p.tiles;
        [t[sel.i], t[hit.i]] = [t[hit.i], t[sel.i]];
        changed('collage');
        return select(hit);
      }
      select(hit);
      if (!hit) return;
    }
  }
  canvas.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, pt);
  beginDrag(corner);
});
canvas.addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId) || !collage.sel) return;
  const before = spread();
  fingers.set(e.pointerId, at(e));
  if (loose(collage.sel)) dragLoose();
  else {
    const now = spread(), tile = item(), img = previewOf(tile);
    if (before.d && now.d) tile.zoom = Math.min(5, Math.max(1, tile.zoom * (now.d / before.d)));
    const { s } = C.fit(tile, img, rectOf(collage.sel));
    tile.cx -= (now.x - before.x) / (s * img.width * tile.crop.w);
    tile.cy -= (now.y - before.y) / (s * img.height * tile.crop.h);
  }
  setCollage({});
});
for (const type of ['pointerup', 'pointercancel']) {
  canvas.addEventListener(type, e => {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size && collage.sel) beginDrag();
    collage.guides = null;
    drawCollage();
  });
}
$('c-stage').addEventListener('pointerdown', e => { if (e.target === $('c-stage')) select(null); });

// ---- Collage buttons ----

for (const b of $('c-tabs').children) b.onclick = () => { collage.tab = b.dataset.v; drawCollage(); };
for (const b of $('c-mode').children) b.onclick = () => setMode(b.dataset.v);
for (const b of $('c-shape').children) b.onclick = () => {
  const { sign, shape } = collage.p, to = b.dataset.v;
  setCollage({ shape: to, out: { ...C.WHOLE }, sign: sign && S.reshape(sign, C.sizeFor(shape, 1000), C.sizeFor(to, 1000)) });
};
$('c-gap').oninput = e => setCollage({ gap: +e.target.value });
$('c-round').oninput = e => setCollage({ round: +e.target.value });
$('c-bg').oninput = e => setCollage({ bg: e.target.value });
$('c-first').onclick = () => { startMode = 'free'; $('f-collage').click(); };
$('c-first-grid').onclick = () => { startMode = 'grid'; $('f-collage').click(); };
$('c-add').onclick = () => $('f-collage').click();
$('c-new').onclick = () => job('Could not start a new collage.', async () => {
  await flush();
  closeCollage();
  toast('Your last collage is in Saved.');
});

$('t-zoom').oninput = e => {
  const t = item(), v = e.target.value / 100;
  if (collage.p.mode === 'free') { t.box.h *= v / t.box.w; t.box.w = v; } else t.zoom = v;
  setCollage({});
};
$('t-swap').onclick = () => { collage.swapping = !collage.swapping; drawCollage(); };
$('t-replace').onclick = () => $('f-replace').click();
$('t-done').onclick = $('w-done').onclick = () => select(null);
$('t-front').onclick = () => restack(collage.p.tiles.length - 1);
$('t-back').onclick = () => restack(0);
function restack(to) {
  const { tiles } = collage.p;
  tiles.splice(to, 0, ...tiles.splice(collage.sel.i, 1));
  select({ kind: 'tile', i: to });
  changed('collage');
}
$('t-remove').onclick = () => {
  const { p } = collage;
  if (p.tiles.length === 1) return toast('A collage needs at least one photo.');
  p.tiles.splice(collage.sel.i, 1);
  p.layout = 0;
  select(null);
  changed('collage');
};

$('t-crop').onclick = async () => {
  const t = item(), img = previewOf(t), old = t.crop;
  const next = await askCrop(img, old, 'Crop photo', 'Crop');
  if (!next) return;
  if (t.box) { // keep what is left at the same size and place
    const [W, H] = C.sizeFor(collage.p.shape, 1000), L = Math.max(W, H), s = t.box.w / (old.w * img.width);
    const mid = (c, pos, len) => c[pos] + c[len] / 2;
    t.box.cx = Math.min(1, Math.max(0, t.box.cx + ((mid(next, 'x', 'w') - mid(old, 'x', 'w')) * img.width * s * L) / W));
    t.box.cy = Math.min(1, Math.max(0, t.box.cy + ((mid(next, 'y', 'h') - mid(old, 'y', 'h')) * img.height * s * L) / H));
    t.box.w = next.w * img.width * s;
    t.box.h = next.h * img.height * s;
  }
  Object.assign(t, { crop: next, zoom: 1, cx: 0.5, cy: 0.5 });
  setCollage({});
};

async function swapPhoto(tile, blob, crop, turned) {
  const id = newId(), img = await toCanvas(blob, PREVIEW);
  keep(id, blob, img);
  if (tile.box) {
    if (turned) tile.box.w = tile.box.h;
    tile.box.h = (tile.box.w * img.height * crop.h) / (img.width * crop.w);
  }
  Object.assign(tile, { photo: id, crop, zoom: 1, cx: 0.5, cy: 0.5 });
  setCollage({});
}
$('t-rotate').onclick = () => job('Could not rotate the photo.', async () => {
  const tile = item(), { crop } = tile, blob = collage.blobs.get(tile.photo), src = await toCanvas(blob, FULL);
  const c = document.createElement('canvas');
  c.width = src.height;
  c.height = src.width;
  const ctx = c.getContext('2d');
  ctx.translate(c.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, 0, 0);
  await swapPhoto(tile, await toBlob(c, blob.type, 0.92), { x: 1 - crop.y - crop.h, y: crop.x, w: crop.h, h: crop.w }, true);
});
pick('f-replace', ([file]) => job('Could not open that photo.', async () => {
  const tile = item();
  if (tile && collage.sel.kind === 'tile') await swapPhoto(tile, await importPhoto(file), { ...C.WHOLE });
}));

pick('f-collage', files => job('Could not open those photos.', async () => {
  const room = C.MAX_TILES - (collage.p?.tiles.length || 0), chosen = files.slice(0, room), blobs = [];
  let failed = 0;
  for (const [i, file] of chosen.entries()) {
    if (chosen.length > 1) toast(`Adding photo ${i + 1} of ${chosen.length}`);
    try { blobs.push(await importPhoto(file)); } catch (e) { console.error(e); failed++; }
  }
  if (blobs.length) await addTiles(blobs);
  if (failed) toast(`${failed} of ${chosen.length} photos could not be opened.`);
  else if (files.length > room) toast(`Added ${room}. A collage holds up to ${C.MAX_TILES} photos.`);
  else $('toast').hidden = true;
  navigator.storage?.persist?.();
}));

// ---- Text ----

for (const key in C.FONTS) {
  const b = document.createElement('button');
  b.className = 'font';
  b.dataset.v = key;
  b.textContent = C.FONTS[key][0];
  b.style.font = C.fontCSS(key, 20);
  b.onclick = () => setText({ font: key });
  $('w-fonts').append(b);
}
C.loadFonts().then(() => drawCollage());

let editing = null; // the text being edited, or null for a new one
function askText(text) {
  editing = text;
  $('words-text').value = text?.text || '';
  $('words').showModal();
  $('words-text').focus();
}
$('c-text').onclick = () => askText(null);
$('w-edit').onclick = () => askText(item());
$('words-cancel').onclick = () => $('words').close();
$('words-ok').onclick = () => {
  const text = $('words-text').value.trim(), { p } = collage;
  $('words').close();
  if (!text) return;
  if (editing) return setText({ text });
  const t = { text, cx: 0.5, cy: 0.5, size: 0.11, color: '#111111', label: true, font: 'modern' };
  const [W, H] = C.sizeFor(p.shape, 1000), wide = C.textBox(ctx2d, t).w;
  t.size *= Math.min(1, (0.9 * W) / Math.max(W, H) / wide);
  t.size = Math.max(0.015, t.size);
  p.texts.push(t);
  select({ kind: 'text', i: p.texts.length - 1 });
  changed('collage');
};
$('w-color').oninput = e => setText({ color: e.target.value });
$('w-size').oninput = e => setText({ size: e.target.value / 1000 });
$('w-label').onclick = () => setText({ label: !item().label });
$('w-remove').onclick = () => {
  collage.p.texts.splice(collage.sel.i, 1);
  select(null);
  changed('collage');
};

// ---- Signature ----

async function renderCollage(p, long, getImage) {
  const c = await C.render(p, long, getImage);
  S.drawSign(c.getContext('2d'), p.sign, c.width, c.height);
  return c;
}

function signed() {
  toast(S.savedMark() ? 'Signed. Tap it to move or change it.'
    : 'Signed, but this phone could not keep the signature for next time.');
}

const setSign = change => setCollage({ sign: S.keepInside({ ...collage.p.sign, ...change }, canvas.width, canvas.height) });
const collageSign = S.signControls(BGS, {
  set: setSign,
  change: async () => {
    const mark = await S.askMark();
    if (mark) setCollage({ sign: S.swapMark(collage.p.sign, mark, canvas.width, canvas.height) });
  },
  remove: () => { select(null); setCollage({ sign: null }); },
  done: () => select(null),
});
$('c-panel').append(collageSign.el);
$('c-sign').onclick = async () => {
  if (collage.p.sign) return select({ kind: 'sign' });
  const mark = await S.getMark();
  if (!mark) return;
  setCollage({ sign: S.placeMark(mark, canvas, collage.p.out) });
  signed();
};

const signNotan = on => { notan.signing = on; notan.original = false; drawNotan(); };
const notanSign = S.signControls(BGS, {
  set: change => setNotan({ sign: S.keepInside({ ...notan.p.sign, ...change }, notan.src.width, notan.src.height) }),
  change: async () => {
    const mark = await S.askMark();
    if (mark) setNotan({ sign: S.swapMark(notan.p.sign, mark, notan.src.width, notan.src.height) });
  },
  remove: () => { notan.signing = false; setNotan({ sign: null }); },
  done: () => signNotan(false),
});
$('n-panel').append(notanSign.el);
$('n-sign').onclick = async () => {
  if (notan.p.sign) return signNotan(true);
  const mark = await S.getMark();
  if (!mark) return;
  setNotan({ sign: S.placeMark(mark, paintedNotan()) });
  signed();
};
const drawSignFrame = S.signDrag($('n-canvas'), {
  get: () => (notan.original ? null : notan.p?.sign), selected: () => notan.signing, select: signNotan, moved: () => setNotan({}),
});

// ---- Final crop, then save ----

$('c-save').onclick = async () => {
  const p = structuredClone(collage.p);
  const out = await askCrop(await renderCollage(p, PREVIEW, previewOf), p.out, 'Crop and save', 'Save picture');
  if (!out) return;
  setCollage({ out });
  await job('Could not make the picture.', async () => {
    const [w, h] = C.sizeFor(p.shape, 1000).map(v => v / 1000);
    // Draw larger when much is cropped away, within what phones can handle.
    const long = Math.min(3600, Math.round(FULL / Math.max(w * out.w, h * out.h)));
    const all = await renderCollage(p, long, t => toCanvas(collage.blobs.get(t.photo), FULL));
    const cut = document.createElement('canvas');
    cut.width = Math.max(1, Math.round(out.w * all.width));
    cut.height = Math.max(1, Math.round(out.h * all.height));
    cut.getContext('2d').drawImage(all, -Math.round(out.x * all.width), -Math.round(out.y * all.height));
    await deliver(await toBlob(cut, 'image/jpeg', 0.93), `collage-${stamp()}.jpg`);
  });
};

// ---- Study ----

const study = setupStudy({ FULL, PREVIEW, newId, press, memo, toast, job, toBlob, toCanvas, photoPart, importPhoto, deliver, stamp, changed, save, flush, pick, swatches, signColours: BGS, signed });
Object.assign(editors, study.editors);
S.loadFonts().then(() => { drawNotan(); study.redraw(); });

// ---- Saved ----

const KINDS = { notan: 'Notan', collage: 'Collage', lines: 'Line drawing', compare: 'Comparison' };

let thumbs = [];
async function drawSaved() {
  await flush();
  const all = (await store.list()).sort((a, b) => b.updated - a.updated);
  thumbs.forEach(URL.revokeObjectURL);
  thumbs = [];
  $('s-none').hidden = all.length > 0;
  $('s-export').disabled = !all.length && !S.savedMark();
  $('s-list').replaceChildren(...all.map(p => {
    const kind = KINDS[p.type];
    const when = new Date(p.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const li = document.createElement('li'), open = document.createElement('button'), img = new Image();
    img.src = URL.createObjectURL(p.thumb);
    thumbs.push(img.src);
    img.alt = '';
    open.className = 'open';
    open.ariaLabel = `Open ${kind.toLowerCase()} from ${when}`;
    open.append(img);
    open.onclick = () => job('Could not open it.', async () => {
      await openProject(p);
      if (study.editors[p.type]) study.show(p.type);
      show(study.editors[p.type] ? 'study' : p.type);
    });
    const meta = document.createElement('div'), label = document.createElement('span'), del = document.createElement('button');
    meta.className = 'meta';
    label.append(Object.assign(document.createElement('b'), { textContent: kind }), ' ', when);
    del.textContent = 'Delete';
    del.ariaLabel = `Delete ${kind.toLowerCase()} from ${when}`;
    del.onclick = () => {
      if (!confirm(`Delete this ${kind.toLowerCase()}? This cannot be undone.`)) return;
      job('Could not delete it.', async () => {
        await store.remove(p);
        if (editors[p.type].p?.id === p.id) editors[p.type].close ? editors[p.type].close() : p.type === 'notan' ? closeNotan() : closeCollage();
        await drawSaved();
      });
    };
    meta.append(label, del);
    li.append(open, meta);
    return li;
  }));
}

function closeNotan() {
  notan.p = null;
  memo.set('notan', null);
  $('n-empty').hidden = false;
  $('n-editor').hidden = true;
}

async function openProject({ thumb, ...p }) {
  lastThumb.set(p.id, thumb);
  if (editors[p.type].open) await editors[p.type].open(p);
  else if (p.type === 'notan') await openNotan(p, await store.photo(p.photo));
  else await openCollage(p);
}

$('s-export').onclick = () => job('Could not make the backup.', async () => {
  await flush();
  const { blob } = await store.exportAll();
  await deliver(blob, `picman-backup-${stamp()}.json`);
});
$('s-import').onclick = () => $('f-backup').click();
pick('f-backup', ([file]) => job('That file is not a Picman backup, or it is damaged. Nothing was changed.', async () => {
  await flush();
  const { count, signed: signature } = await store.importAll(file);
  for (const type in editors) {
    const id = editors[type].p?.id, p = id && await store.get(id);
    if (p && p.updated > editors[type].p.updated) await openProject(p);
  }
  await drawSaved();
  toast(count ? `Restored ${count} ${count === 1 ? 'item' : 'items'}.`
    : signature ? 'Restored your signature.' : 'Everything in that backup is already here.');
}));

// ---- Shell ----

function pick(id, onFiles) {
  $(id).addEventListener('change', e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) onFiles(files);
  });
}

const tabs = [...document.querySelectorAll('nav button')];
function show(view) {
  for (const b of tabs) {
    const on = b.dataset.view === view;
    $('view-' + b.dataset.view).hidden = !on;
    on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  }
  memo.set('view', view);
  if (view === 'saved') drawSaved().catch(e => { console.error(e); toast('Could not read saved work on this phone.'); });
}
for (const b of tabs) b.onclick = () => show(b.dataset.view);

async function start() {
  const view = memo.get('view');
  show(tabs.some(b => b.dataset.view === view) ? view : 'notan');
  await job('Could not reopen your last work.', async () => {
    await store.tidy();
    for (const type in editors) {
      const p = memo.get(type) && await store.get(memo.get(type));
      if (p) await openProject(p);
    }
  });
}
start();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
