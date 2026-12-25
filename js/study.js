// The Study tab: line drawings, and comparing your own work with the reference.
// app.js passes in the shared tools and adds what this returns to its editors.

import * as L from './lines.js';
import * as K from './compare.js';
import * as S from './sign.js';
import { askCrop } from './crop.js';
import { WHOLE } from './collage.js';
import * as store from './store.js';

const $ = id => document.getElementById(id);

export function setupStudy({ FULL, PREVIEW, newId, press, memo, toast, job, toBlob, toCanvas, photoPart, importPhoto, deliver, stamp, changed, save, flush, pick, swatches, signColours, signed }) {
  const TOOLS = ['lines', 'compare'];

  // ---- Which tool ----

  function show(tool) {
    for (const b of $('st-tools').children) press(b, b.dataset.v === tool);
    for (const t of TOOLS) $('st-' + t).hidden = t !== tool;
    memo.set('study', tool);
  }
  for (const b of $('st-tools').children) b.onclick = () => show(b.dataset.v);

  // Every picture this tab saves passes through here, finished and at full size.
  async function finished(type) {
    await S.loadFonts(); // for a typed signature
    return type === 'lines' ? fullLines() : fullCompare();
  }

  // ---- Signing, the same way in both tools ----

  // on has: canvas, button, panel, hidden() while the sign must not be touched, set(change), draw(), paint().
  function signing(ed, on) {
    const select = yes => { ed.signing = yes; on.draw(); };
    const size = () => [on.canvas.width, on.canvas.height];
    const controls = S.signControls(signColours, {
      set: change => on.set({ sign: S.keepInside({ ...ed.p.sign, ...change }, ...size()) }),
      change: async () => {
        const mark = await S.askMark();
        if (mark) on.set({ sign: S.swapMark(ed.p.sign, mark, ...size()) });
      },
      remove: () => { ed.signing = false; on.set({ sign: null }); },
      done: () => select(false),
    });
    on.panel.append(controls.el);
    on.button.onclick = async () => {
      ed.original = false;
      if (ed.p.sign) return select(true);
      const mark = await S.getMark();
      if (!mark) return;
      on.set({ sign: S.placeMark(mark, on.paint()) });
      signed();
    };
    const frame = S.signDrag(on.canvas, {
      get: () => (on.hidden() ? null : ed.p?.sign), selected: () => ed.signing, select, moved: () => on.set({}),
    });
    // Call after drawing the picture.
    return () => {
      controls.el.classList.toggle('off', !ed.signing);
      if (ed.p.sign) controls.show(ed.p.sign);
      frame();
    };
  }

  // ---- Line drawing ----

  const PENS = [['Black', '#111111'], ['Grey', '#8a8a8a'], ['Sepia', '#6b3f22'], ['Red', '#b5402c'], ['Blue', '#2447e6'], ['Light blue', '#8fc7ea']];
  const lines = { p: null, src: null, strokes: null, fresh: new Map(), original: false, signing: false, open: openLines, close: closeLines, picture: paintedLines };
  swatches($('l-pens'), PENS, color => setLines({ color }));

  async function openLines(p, blob, isNew) {
    blob ||= await store.photo(p.photo);
    const src = await photoPart(blob, p.crop, L.LOOK);
    await flush();
    Object.assign(lines, { p, blob, src, strokes: null, original: false, signing: false, fresh: new Map(isNew ? [[p.photo, blob]] : []) });
    memo.set('lines', p.id);
    $('l-empty').hidden = true;
    $('l-editor').hidden = false;
    drawLines();
  }

  function closeLines() {
    Object.assign(lines, { p: null, src: null, strokes: null });
    memo.set('lines', null);
    $('l-empty').hidden = false;
    $('l-editor').hidden = true;
  }

  function setLines(change) {
    Object.assign(lines.p, change);
    lines.original = false;
    drawSoon();
    changed('lines');
  }

  // Finding the strokes is the slow part. It happens once per photo, when first needed.
  function paintLines(canvas, long) {
    const { p, src } = lines, k = long / Math.max(src.width, src.height);
    lines.strokes ||= L.findLines(src);
    L.drawLines(canvas, lines.strokes, Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k)), p);
    S.drawSign(canvas.getContext('2d'), p.sign, canvas.width, canvas.height);
    return canvas;
  }
  function paintedLines() { return paintLines(document.createElement('canvas'), PREVIEW); }
  function fullLines() { return paintLines(document.createElement('canvas'), FULL); }

  let waiting = 0;
  function drawSoon() {
    waiting ||= requestAnimationFrame(() => { waiting = 0; drawLines(); });
  }

  function drawLines() {
    const { p, src, original } = lines, canvas = $('l-canvas');
    if (!p || !canvas.clientWidth) return; // drawn when the tab is opened
    if (original) {
      canvas.width = src.width;
      canvas.height = src.height;
      canvas.getContext('2d').drawImage(src, 0, 0);
    } else paintLines(canvas, L.LOOK);
    showLinesSign();
    $('l-main').classList.toggle('off', lines.signing);
    $('l-detail').value = p.detail;
    $('l-thick').value = p.thick;
    $('l-color').value = p.color;
    [...$('l-pens').children].forEach((b, i) => press(b, PENS[i][1] === p.color));
    press($('l-original'), original);
  }
  const showLinesSign = signing(lines, { canvas: $('l-canvas'), button: $('l-sign'), panel: $('l-panel'),
    hidden: () => lines.original, set: setLines, draw: () => { lines.original = false; drawLines(); }, paint: paintedLines });
  new ResizeObserver(() => drawLines()).observe($('l-canvas'));

  $('l-detail').oninput = e => setLines({ detail: +e.target.value });
  $('l-thick').oninput = e => setLines({ thick: +e.target.value });
  $('l-color').oninput = e => setLines({ color: e.target.value });
  $('l-original').onclick = () => { lines.original = !lines.original; lines.signing = false; drawLines(); };
  $('l-first').onclick = $('l-new').onclick = () => $('f-lines').click();

  pick('f-lines', ([file]) => job('Could not open that photo.', async () => {
    const blob = await importPhoto(file), old = lines.p;
    await openLines({
      id: newId(), type: 'lines', photo: newId(),
      detail: old?.detail ?? 60, thick: old?.thick ?? 45, color: old?.color || PENS[0][1], crop: { ...WHOLE }, sign: null,
    }, blob, true);
    save('lines');
    if (!lines.strokes?.length) toast('No clear lines in this photo. Try one with stronger light and dark.');
    navigator.storage?.persist?.();
  }));

  $('l-crop').onclick = () => job('Could not crop the photo.', async () => {
    const { p, blob, src } = lines, crop = await askCrop(await toCanvas(blob, PREVIEW), p.crop || WHOLE, 'Crop photo', 'Crop');
    if (!crop) return;
    const next = await photoPart(blob, crop, L.LOOK);
    if (p.sign) p.sign = S.reshape(p.sign, [src.width, src.height], [next.width, next.height]);
    Object.assign(lines, { src: next, strokes: null });
    setLines({ crop });
  });

  $('l-save').onclick = () => job('Could not make the picture.', async () =>
    deliver(await toBlob(await finished('lines'), 'image/png'), `lines-${stamp()}.png`));

  // ---- Compare my work ----

  const compare = { p: null, img: new Map(), blobs: new Map(), fresh: new Map(), signing: false, chosen: 'work', photos: false, shape: null, open: openCompare, close: closeCompare, picture: paintedCompare };
  const canvas = $('k-canvas'), ctx = canvas.getContext('2d');
  const photo = which => compare.img.get(compare.p[which]);
  const NAMES = { ref: 'Reference', work: 'My work' };
  const fingers = new Map();
  let grip = null; // where the fingers and the photo were when this touch began

  async function openCompare(p) {
    const img = new Map(), blobs = new Map();
    p.crops ||= { ref: WHOLE, work: WHOLE };
    p.frames ||= { ref: K.START, work: K.START };
    for (const which of ['ref', 'work']) {
      const id = p[which];
      if (!id) continue;
      blobs.set(id, await store.photo(id));
      img.set(id, await photoPart(blobs.get(id), p.crops[which], PREVIEW));
    }
    await flush();
    Object.assign(compare, { p, img, blobs, fresh: new Map(), signing: false, chosen: 'work', photos: false, shape: null });
    memo.set('compare', p.id);
    drawCompare();
  }

  function closeCompare() {
    Object.assign(compare, { p: null, img: new Map(), blobs: new Map(), fresh: new Map(), signing: false, chosen: 'work', photos: false, shape: null });
    grip = null;
    memo.set('compare', null);
    drawCompare();
  }

  function setCompare(change) {
    grip = null; // the photo a finger holds may have changed
    Object.assign(compare.p, change);
    drawCompare();
    changed('compare');
  }

  // What a drag, Size, Rotate and Reset act on: side by side the chosen photo inside its
  // own half, otherwise my work over the reference.
  const mover = () => (compare.p.view === 'side' ? compare.chosen : 'work');
  const placing = () => (compare.p.view === 'side' ? compare.p.frames[compare.chosen] : compare.p.align);
  const space = (W, H) => K.place(compare.p, photo('ref'), photo('work'), W, H, mover());
  function setPlacing(next) {
    const { p, chosen } = compare, a = K.keep(next, space(...K.sizeFor(p, photo('ref'), photo('work'), 1000)), photo(mover()));
    if (p.view === 'side') p.frames = { ...p.frames, [chosen]: a };
    else p.align = a;
    compareSoon();
  }
  // Side by side the middle of the half stays put; laid over, the middle of my work does.
  function adjust(k, turn) {
    const was = placing(), middle = compare.p.view === 'side' ? { x: 0, y: 0 } : was;
    setPlacing(K.moved(was, middle, middle, k, turn));
  }

  // For drags and sliders: at most one quick drawing per screen refresh, then a fine one at rest.
  let soon = 0, rest = 0;
  function compareSoon() {
    soon ||= requestAnimationFrame(() => { soon = 0; drawCompare('medium'); });
    clearTimeout(rest);
    rest = setTimeout(drawCompare, 150);
    changed('compare');
  }

  // which is 'ref' or 'work'.
  async function usePhoto(which, blob, crop = WHOLE) {
    const id = newId(), img = await photoPart(blob, crop, PREVIEW);
    compare.p ||= { id: newId(), type: 'compare', ref: null, work: null, view: 'side', fade: 50, wipe: 50, gray: false, crops: { ref: WHOLE, work: WHOLE }, align: K.START, frames: { ref: K.START, work: K.START }, sign: null };
    compare.p[which] = id;
    compare.p.frames = { ...compare.p.frames, [which]: K.START };
    compare.p.crops = { ...compare.p.crops, [which]: crop };
    compare.img.set(id, img);
    compare.blobs.set(id, blob);
    compare.fresh.set(id, blob);
  }

  function paintCompare(target, long, ref, work) {
    const [w, h] = K.sizeFor(compare.p, ref, work, long);
    target.width = w;
    target.height = h;
    K.draw(target.getContext('2d'), compare.p, w, h, ref, work);
    S.drawSign(target.getContext('2d'), compare.p.sign, w, h);
    return target;
  }
  function paintedCompare() { return paintCompare(document.createElement('canvas'), 360, photo('ref'), photo('work')); }

  async function fullCompare() {
    const { p, blobs } = compare, ref = await photoPart(blobs.get(p.ref), p.crops.ref, FULL), work = await photoPart(blobs.get(p.work), p.crops.work, FULL);
    const long = p.view === 'side' ? FULL : Math.max(ref.width, ref.height, work.width, work.height);
    return paintCompare(document.createElement('canvas'), long, ref, work);
  }

  function drawCompare(quality) {
    const { p, photos, chosen } = compare, busy = photos || compare.signing;
    $('k-empty').hidden = !!p;
    $('k-editor').hidden = !p;
    if (!p) return;

    const stage = $('k-stage'), dpr = Math.min(3, devicePixelRatio || 1), ref = photo('ref'), work = photo('work');
    const [aw, ah] = K.sizeFor(p, ref, work, 1000);
    // Another view or photo can change the shape of the picture. The signature keeps its corner.
    if (p.sign && compare.shape) p.sign = S.reshape(p.sign, compare.shape, [aw, ah]);
    compare.shape = [aw, ah];
    const k = Math.min((stage.clientWidth - 28) / aw, (stage.clientHeight - 28) / ah);
    if (k > 0) {
      const w = Math.round(aw * k), h = Math.round(ah * k), W = Math.round(w * dpr), H = Math.round(h * dpr);
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      K.draw(ctx, p, W, H, ref, work, quality);
      S.drawSign(ctx, p.sign, W, H);
      if (work && p.view === 'wipe' && !busy) drawKnob(knobAt(W, dpr), H / 2, dpr);
      if (work && p.view === 'side' && !compare.signing) drawChosen(space(W, H), dpr);
    }

    const off = (id, hide) => $(id).classList.toggle('off', hide);
    showCompareSign();
    off('k-main', !work || busy);
    off('k-step', !!work || photos);
    off('k-photo', !photos || compare.signing);
    off('k-slide', !work || busy || p.view === 'side');
    off('k-pick', !work || busy || p.view !== 'side');
    for (const b of parts) press(b, b.dataset.part === chosen);
    $('k-swap').disabled = $('k-part').lastElementChild.disabled = !work;
    for (const b of $('k-view').children) press(b, b.dataset.v === p.view);
    const mine = Math.round(p.fade), fading = p.view === 'fade';
    $('k-slide-ref').textContent = fading ? `Reference\n${100 - mine}%` : 'Reference';
    $('k-slide-work').textContent = fading ? `My work\n${mine}%` : 'My work';
    $('k-amount').ariaLabel = fading ? 'Fade from the reference to my work' : 'Move the line between the two';
    $('k-amount').value = p.view === 'wipe' ? p.wipe : p.fade;
    $('k-amount').ariaValueText = fading ? `My work ${mine}%` : `${Math.round(p.wipe)}%`;
    press($('k-gray'), p.gray);
    const a = placing(), name = NAMES[mover()], turned = a.angle.toFixed(1).replace('-0.0', '0.0');
    $('k-size').value = Math.log2(a.scale) * 100;
    $('k-size').ariaLabel = `Size, ${name}`;
    $('k-size').ariaValueText = $('k-size-now').textContent = `${Math.round(a.scale * 100)}%`;
    $('k-angle').value = a.angle;
    $('k-angle').ariaLabel = `Rotate, ${name}`;
    $('k-angle').ariaValueText = `${turned} degrees`;
    $('k-angle-now').textContent = `${turned}°`;
    canvas.ariaLabel = work ? `Comparison preview. Drag or use the arrow keys to move: ${name}` : 'Comparison preview';
  }
  // Set up before the touch handlers below, so a touch on the signature does not also move a photo.
  const showCompareSign = signing(compare, { canvas, button: $('k-sign'), panel: $('k-panel'),
    hidden: () => !compare.p?.work || fingers.size > 0, set: setCompare, draw: drawCompare, paint: paintedCompare });
  new ResizeObserver(() => drawCompare()).observe($('k-stage'));

  // Near either end the knob stays whole, so it can always be reached.
  const knobAt = (W, dpr) => Math.min(W - 16 * dpr, Math.max(16 * dpr, (W * compare.p.wipe) / 100));

  // Only on the screen, never in the saved picture.
  function drawChosen(r, dpr) {
    for (const [colour, width] of [['#ffffff', 5], ['#2447e6', 3]]) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width * dpr;
      ctx.strokeRect(r.x + 2.5 * dpr, r.y + 2.5 * dpr, r.w - 5 * dpr, r.h - 5 * dpr);
    }
  }

  function drawKnob(x, y, dpr) {
    ctx.beginPath();
    ctx.arc(x, y, 14 * dpr, 0, 7);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#2447e6';
    ctx.lineWidth = 2.5 * dpr;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const way of [-1, 1]) {
      ctx.moveTo(x + 4 * way * dpr, y - 4 * dpr);
      ctx.lineTo(x + 8 * way * dpr, y);
      ctx.lineTo(x + 4 * way * dpr, y + 4 * dpr);
    }
    ctx.stroke();
  }

  // ---- Touch: one finger moves a photo, or the wipe line; two fingers resize and turn the photo ----

  const SLOP = 3, STIFF = 7; // pixels before a tap is a drag, and degrees before a pinch also turns

  // Middle of the fingers from the centre of the photo's space, in its longest side; how
  // far apart they are; and the angle of the line between them.
  function hold() {
    const box = canvas.getBoundingClientRect(), r = space(box.width, box.height), long = Math.max(r.w, r.h);
    const [a, b = a] = [...fingers.values()];
    return { x: ((a.x + b.x) / 2 - box.left - r.x - r.w / 2) / long, y: ((a.y + b.y) / 2 - box.top - r.y - r.h / 2) / long,
      d: Math.hypot(a.x - b.x, a.y - b.y), turn: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
  }
  const regrip = started => { grip = fingers.size ? { from: hold(), was: placing(), started } : null; };

  // Otherwise the browser takes a quick flick for scrolling and swallows the next tap on a button.
  canvas.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  canvas.addEventListener('pointerdown', e => {
    const { p } = compare;
    if (!p.work || e.button || compare.signing || fingers.size >= 2 || (grip?.line && grip.started)) return;
    const box = canvas.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
    if (!fingers.size && p.view === 'side') {
      const r = K.place(p, photo('ref'), photo('work'), box.width, box.height, 'work');
      choose(r.x ? (x > r.x ? 'work' : 'ref') : y > r.y ? 'work' : 'ref');
    }
    const line = !fingers.size && p.view === 'wipe' && Math.abs(x - knobAt(box.width, 1)) < 22;
    if (!line && (p.view === 'fade' ? p.fade < 1 : p.view === 'wipe' && p.wipe > 99)) return toast('Slide towards My work to see it, then move it.');
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (line) grip = { line, x: e.clientX, wipe: p.wipe, width: box.width };
    else regrip(fingers.size > 1);
  });
  canvas.addEventListener('pointermove', e => {
    const finger = fingers.get(e.pointerId);
    if (!finger || !grip) return;
    if (!grip.started && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) < SLOP) return;
    grip.started = true;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (grip.line) {
      compare.p.wipe = Math.min(100, Math.max(0, grip.wipe + ((e.clientX - grip.x) / grip.width) * 100));
      return compareSoon();
    }
    const { from, was } = grip, now = hold(), twist = ((now.turn - from.turn + 540) % 360) - 180;
    setPlacing(K.moved(was, from, now, from.d && now.d ? now.d / from.d : 1, fingers.size > 1 ? Math.sign(twist) * Math.max(0, Math.abs(twist) - STIFF) : 0));
  });
  for (const type of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(type, e => { if (fingers.delete(e.pointerId)) regrip(true); });
  }
  canvas.onkeydown = e => {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!way || !compare.p.work || compare.signing) return;
    e.preventDefault();
    const a = placing(), step = e.shiftKey ? 0.02 : 0.002;
    setPlacing({ ...a, x: a.x + way[0] * step, y: a.y + way[1] * step });
  };

  // ---- Compare buttons ----

  for (const b of $('k-view').children) b.onclick = () => setCompare({ view: b.dataset.v });
  $('k-amount').oninput = e => { compare.p[compare.p.view] = +e.target.value; compareSoon(); };
  $('k-gray').onclick = () => setCompare({ gray: !compare.p.gray });
  $('k-size').oninput = e => adjust(2 ** (e.target.value / 100) / placing().scale, 0);
  $('k-angle').oninput = e => adjust(1, e.target.value - placing().angle);
  $('k-reset').onclick = () => setPlacing(K.START);
  $('k-swap').onclick = () => {
    const { p, chosen } = compare, turn = ({ ref, work }) => ({ ref: work, work: ref });
    compare.chosen = chosen === 'ref' ? 'work' : 'ref'; // the same photo stays chosen
    setCompare({ align: K.swapped(p.align, photo('ref'), photo('work')), ref: p.work, work: p.ref, crops: turn(p.crops), frames: turn(p.frames) });
  };

  // ---- One of the two photos: choose, replace, crop or turn it ----

  const parts = document.querySelectorAll('#st-compare [data-part]');
  const choose = part => { compare.chosen = part; drawCompare(); };
  for (const b of parts) b.onclick = () => choose(b.dataset.part);
  const showPhotos = on => { Object.assign(compare, { photos: on, signing: false }); drawCompare(); };
  $('k-photos').onclick = () => showPhotos(true);
  $('k-step-ref').onclick = () => { compare.chosen = 'ref'; showPhotos(true); };
  $('k-photo-done').onclick = () => { if (!compare.p.work) compare.chosen = 'work'; showPhotos(false); };
  $('k-replace').onclick = () => $('f-' + compare.chosen).click();
  $('k-crop').onclick = () => job('Could not crop the photo.', async () => {
    const { p, chosen: part, blobs } = compare, whole = await toCanvas(blobs.get(p[part]), PREVIEW);
    const crop = await askCrop(whole, p.crops[part], part === 'ref' ? 'Crop reference' : 'Crop my work', 'Crop');
    if (!crop) return;
    const crops = { ...p.crops, [part]: crop };
    let { align } = p;
    if (p.work) {
      const other = await toCanvas(blobs.get(part === 'ref' ? p.work : p.ref), PREVIEW), [ref, work] = part === 'ref' ? [whole, other] : [other, whole];
      align = K.recropped(align, ref, work, p.crops, crops);
    }
    compare.img.set(p[part], await photoPart(blobs.get(p[part]), crop, PREVIEW));
    // Side by side, a new crop shows all of itself.
    setCompare({ crops, align, frames: { ...p.frames, [part]: K.START } });
  });
  $('k-turn').onclick = () => job('Could not turn the photo.', async () => {
    const { p, chosen: part } = compare, blob = compare.blobs.get(p[part]), src = await toCanvas(blob, FULL), c = document.createElement('canvas');
    c.width = src.height;
    c.height = src.width;
    const turned = c.getContext('2d'), old = p.crops[part];
    turned.translate(c.width, 0);
    turned.rotate(Math.PI / 2);
    turned.drawImage(src, 0, 0);
    await usePhoto(part, await toBlob(c, 'image/jpeg', 0.92), { x: 1 - old.y - old.h, y: old.x, w: old.h, h: old.w });
    setCompare({});
  });

  $('k-first').onclick = () => $('f-ref').click();
  $('k-add').onclick = () => $('f-work').click();
  $('k-new').onclick = $('k-restart').onclick = () => job('Could not start a new comparison.', async () => {
    await flush();
    closeCompare();
    toast('Your last comparison is in Saved.');
  });

  for (const which of ['ref', 'work']) {
    pick('f-' + which, ([file]) => job('Could not open that photo.', async () => {
      const first = which === 'work' && !compare.p?.work;
      await usePhoto(which, await importPhoto(file));
      compare.p.align = K.START;
      if (first) toast('Drag a photo to move it. Pinch to resize.');
      drawCompare();
      save('compare');
      navigator.storage?.persist?.();
    }));
  }

  $('k-save').onclick = () => job('Could not make the picture.', async () =>
    deliver(await toBlob(await finished('compare'), 'image/jpeg', 0.93), `compare-${stamp()}.jpg`));

  show(TOOLS.includes(memo.get('study')) ? memo.get('study') : 'lines');
  return { show, redraw: () => { drawLines(); drawCompare(); }, editors: { lines, compare } };
}
