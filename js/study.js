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

  const compare = { p: null, img: new Map(), blobs: new Map(), fresh: new Map(), lining: false, signing: false, part: null, shape: null, open: openCompare, close: closeCompare, picture: paintedCompare };
  const canvas = $('k-canvas'), ctx = canvas.getContext('2d');
  const photo = which => compare.img.get(compare.p[which]);

  async function openCompare(p) {
    const img = new Map(), blobs = new Map();
    p.crops ||= { ref: WHOLE, work: WHOLE };
    for (const which of ['ref', 'work']) {
      const id = p[which];
      if (!id) continue;
      blobs.set(id, await store.photo(id));
      img.set(id, await photoPart(blobs.get(id), p.crops[which], PREVIEW));
    }
    await flush();
    Object.assign(compare, { p, img, blobs, fresh: new Map(), lining: false, signing: false, part: null, shape: null });
    memo.set('compare', p.id);
    drawCompare();
  }

  function closeCompare() {
    Object.assign(compare, { p: null, img: new Map(), blobs: new Map(), fresh: new Map(), lining: false, signing: false, part: null, shape: null });
    memo.set('compare', null);
    drawCompare();
  }

  function setCompare(change) {
    Object.assign(compare.p, change);
    drawCompare();
    changed('compare');
  }
  const setAlign = change => setCompare({ align: K.limit({ ...compare.p.align, ...change }) });

  // which is 'ref' or 'work'.
  async function usePhoto(which, blob, crop = WHOLE) {
    const id = newId(), img = await photoPart(blob, crop, PREVIEW);
    compare.p ||= { id: newId(), type: 'compare', ref: null, work: null, view: 'side', fade: 50, wipe: 50, gray: false, crops: { ref: WHOLE, work: WHOLE }, align: { ...K.START }, sign: null };
    compare.p[which] = id;
    compare.p.crops = { ...compare.p.crops, [which]: crop };
    compare.img.set(id, img);
    compare.blobs.set(id, blob);
    compare.fresh.set(id, blob);
  }

  function lineUp(on) {
    const { p } = compare;
    compare.lining = on;
    compare.signing = false;
    if (on && p.view === 'side') p.view = 'fade';
    if (on && p.view === 'fade' && (p.fade < 15 || p.fade > 85)) p.fade = 50; // both must show
    setCompare({});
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

  function drawCompare() {
    const { p, lining } = compare;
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
      K.draw(ctx, p, W, H, ref, work);
      S.drawSign(ctx, p.sign, W, H);
      if (work && p.view === 'wipe' && !lining && !compare.signing) drawKnob((W * p.wipe) / 100, H / 2, dpr);
    }

    const off = (id, hide) => $(id).classList.toggle('off', hide);
    showCompareSign();
    off('k-main', !work || lining || compare.signing || !!compare.part);
    off('k-line', !work || !lining);
    off('k-step', !!work || !!compare.part);
    off('k-photo', !compare.part);
    $('k-photo-name').textContent = compare.part === 'work' ? 'My work' : 'Reference';
    off('k-slide', !work || lining || compare.signing || !!compare.part || p.view === 'side');
    for (const b of $('k-view').children) press(b, b.dataset.v === p.view);
    const mine = Math.round(p.fade), fading = p.view === 'fade';
    $('k-slide-ref').textContent = fading ? `Reference ${100 - mine}%` : 'Reference';
    $('k-slide-work').textContent = fading ? `My work ${mine}%` : 'My work';
    $('k-amount').ariaLabel = fading ? 'Fade from the reference to my work' : 'Move the line between the two';
    $('k-amount').value = p.view === 'wipe' ? p.wipe : p.fade;
    press($('k-gray'), p.gray);
    $('k-size').value = Math.log2(p.align.scale) * 100;
    $('k-size').ariaValueText = `${Math.round(p.align.scale * 100)}%`;
    $('k-angle').value = p.align.angle;
    $('k-angle').ariaValueText = `${p.align.angle.toFixed(1)} degrees`;
  }
  // Set up before the touch handlers below, so a touch on the signature does not also wipe.
  const showCompareSign = signing(compare, { canvas, button: $('k-sign'), panel: $('k-panel'),
    hidden: () => compare.lining || !compare.p?.work, set: setCompare, draw: drawCompare, paint: paintedCompare });
  new ResizeObserver(() => drawCompare()).observe($('k-stage'));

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

  // ---- Touch: lining up moves the work, two fingers resize it. Otherwise a drag wipes. ----

  const fingers = new Map();
  let grip = null; // where the fingers and the work were when this touch began
  const at = e => {
    const b = canvas.getBoundingClientRect();
    return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height };
  };
  // Middle of the fingers from the centre of the picture, in its longest side, and how far apart they are.
  function hold() {
    const { width: W, height: H } = canvas, long = Math.max(W, H);
    const [a, b = a] = [...fingers.values()].map(f => ({ x: ((f.x - 0.5) * W) / long, y: ((f.y - 0.5) * H) / long }));
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  }
  const regrip = () => { grip = fingers.size ? { from: hold(), was: compare.p.align } : null; };

  canvas.addEventListener('pointerdown', e => {
    const { p, lining } = compare;
    if (!p.work || compare.signing || fingers.size >= 2 || (!lining && p.view !== 'wipe')) return;
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, at(e));
    if (lining) regrip();
    else setCompare({ wipe: Math.min(100, Math.max(0, at(e).x * 100)) });
  });
  canvas.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, at(e));
    if (!compare.lining) return setCompare({ wipe: Math.min(100, Math.max(0, at(e).x * 100)) });
    if (!grip) return;
    const now = hold(), { from, was } = grip;
    const scale = K.limit({ ...was, scale: was.scale * (from.d && now.d ? now.d / from.d : 1) }).scale, k = scale / was.scale;
    setAlign({ x: now.x + (was.x - from.x) * k, y: now.y + (was.y - from.y) * k, scale });
  });
  for (const type of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(type, e => { if (fingers.delete(e.pointerId)) regrip(); });
  }

  // ---- Compare buttons ----

  for (const b of $('k-view').children) b.onclick = () => setCompare({ view: b.dataset.v });
  $('k-amount').oninput = e => setCompare({ [compare.p.view]: +e.target.value });
  $('k-gray').onclick = () => setCompare({ gray: !compare.p.gray });
  $('k-lineup').onclick = () => lineUp(true);
  $('k-done').onclick = () => lineUp(false);
  $('k-size').oninput = e => setAlign({ scale: 2 ** (e.target.value / 100) });
  $('k-angle').oninput = e => setAlign({ angle: +e.target.value });
  $('k-reset').onclick = () => setAlign(K.START);
  $('k-swap').onclick = () => {
    const { p } = compare;
    setCompare({ align: K.swapped(p.align, photo('ref'), photo('work')), ref: p.work, work: p.ref, crops: { ref: p.crops.work, work: p.crops.ref } });
  };
  // ---- One of the two photos: replace, crop or turn it ----

  const openPart = part => { compare.part = part; compare.signing = false; drawCompare(); };
  $('k-ref').onclick = $('k-step-ref').onclick = () => openPart('ref');
  $('k-work').onclick = () => openPart('work');
  $('k-photo-done').onclick = () => openPart(null);
  $('k-replace').onclick = () => $('f-' + compare.part).click();
  $('k-crop').onclick = () => job('Could not crop the photo.', async () => {
    const { p, part, blobs } = compare, whole = await toCanvas(blobs.get(p[part]), PREVIEW);
    const crop = await askCrop(whole, p.crops[part], part === 'ref' ? 'Crop reference' : 'Crop my work', 'Crop');
    if (!crop) return;
    const crops = { ...p.crops, [part]: crop };
    let { align } = p;
    if (p.work) {
      const other = await toCanvas(blobs.get(part === 'ref' ? p.work : p.ref), PREVIEW), [ref, work] = part === 'ref' ? [whole, other] : [other, whole];
      align = K.recropped(align, ref, work, p.crops, crops);
    }
    compare.img.set(p[part], await photoPart(blobs.get(p[part]), crop, PREVIEW));
    setCompare({ crops, align });
  });
  $('k-turn').onclick = () => job('Could not turn the photo.', async () => {
    const { p, part } = compare, blob = compare.blobs.get(p[part]), src = await toCanvas(blob, FULL), c = document.createElement('canvas');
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
      await usePhoto(which, await importPhoto(file));
      compare.p.align = { ...K.START };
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
