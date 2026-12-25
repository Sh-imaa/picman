// Everything is kept in IndexedDB on this device.
// "projects" holds settings and a small thumbnail; "photos" holds the images they use.
// The signature is small and lives in localStorage; see sign.js.

import { savedMark, keepMark, cleanMark, cleanSign } from './sign.js';

let opening;
function open() {
  opening ||= new Promise((ok, fail) => {
    const req = indexedDB.open('picman', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', { keyPath: 'id' });
      req.result.createObjectStore('photos');
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  opening.catch(() => { opening = null; });
  return opening;
}

async function run(mode, work) {
  const db = await open();
  return new Promise((ok, fail) => {
    const tx = db.transaction(['projects', 'photos'], mode);
    const req = work(tx.objectStore('projects'), tx.objectStore('photos'));
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => fail(tx.error);
  });
}

export const list = () => run('readonly', projects => projects.getAll());
export const get = id => run('readonly', projects => projects.get(id));
export const photo = id => run('readonly', (_, photos) => photos.get(id));

// Project and its new photos go in together, so neither exists without the other.
export const put = (project, newPhotos = []) => run('readwrite', (projects, photos) => {
  for (const [id, blob] of newPhotos) photos.put(blob, id);
  projects.put(project);
});

export const photoIds = p => (p.type === 'notan' || p.type === 'lines' ? [p.photo]
  : p.type === 'compare' ? [p.ref, p.work].filter(Boolean) : p.tiles.map(t => t.photo));

export const remove = project => run('readwrite', (projects, photos) => {
  photoIds(project).forEach(id => photos.delete(id));
  projects.delete(project.id);
});

// Drop photos that no project uses any more (removed or replaced in a collage).
export const tidy = () => run('readwrite', (projects, photos) => {
  const all = projects.getAll();
  all.onsuccess = () => {
    const used = new Set(all.result.flatMap(photoIds));
    const keys = photos.getAllKeys();
    keys.onsuccess = () => keys.result.forEach(k => used.has(k) || photos.delete(k));
  };
});

// ---- Backup file ----

const toDataURL = blob => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => fail(r.error);
  r.readAsDataURL(blob);
});

function fromDataURL(url) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url);
  if (!m) throw new Error('bad image');
  return new Blob([Uint8Array.from(atob(m[2]), c => c.charCodeAt(0))], { type: m[1] });
}

export async function exportAll() {
  const projects = await list();
  const parts = [`{"app":"picman","version":1,"signature":${JSON.stringify(savedMark())},"projects":[`];
  for (const [i, p] of projects.entries()) {
    const images = {};
    for (const id of photoIds(p)) images[id] = await toDataURL(await photo(id));
    parts.push(i ? ',' : '', JSON.stringify({ ...p, thumb: await toDataURL(p.thumb), images }));
  }
  parts.push(']}');
  return { blob: new Blob(parts, { type: 'application/json' }), count: projects.length };
}

const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const crop = c => {
  const w = num(c?.w, 0.02, 1, 1), h = num(c?.h, 0.02, 1, 1);
  return { x: num(c?.x, 0, 1 - w, 0), y: num(c?.y, 0, 1 - h, 0), w, h };
};
const box = b => (b ? { cx: num(b.cx, 0, 1, 0.5), cy: num(b.cy, 0, 1, 0.5), w: num(b.w, 0.01, 4, 0.4), h: num(b.h, 0.01, 4, 0.4) } : null);
const placed = a => ({ x: num(a?.x, -3, 3, 0), y: num(a?.y, -3, 3, 0), scale: num(a?.scale, 0.2, 5, 1), angle: num(a?.angle, -20, 20, 0) }); // see compare.js
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);

// Rebuild each project field by field, so a damaged file cannot break the app.
// It also fills in settings that did not exist when older work was saved.
export function clean(p) {
  if (typeof p.id !== 'string') throw new Error('bad project');
  const base = { id: p.id, type: p.type, updated: num(p.updated, 0, 1e15, 0) };
  if (p.type === 'notan') {
    const tones = Math.round(num(p.tones, 2, 4, 2));
    const cuts = Array.isArray(p.cuts) ? p.cuts.map(c => num(c, 1, 255, 128)).sort((a, b) => a - b) : [];
    // Two later looks, now gone, saved "detail" and cuts made for other brightness maths.
    const later = Number.isFinite(p.detail), ok = !later && cuts.length === tones - 1;
    const black = later && p.dark === '#000000' && p.light === '#ffffff';
    return { ...base, photo: String(p.photo), tones, crop: crop(p.crop), cuts: ok ? cuts : [], auto: !ok || !!p.auto, simplify: num(p.simplify, 0, 100, 20),
      invert: !!p.invert, dark: black ? '#111111' : hex(p.dark, '#111111'), light: hex(p.light, '#ffffff'), sign: cleanSign(p.sign) };
  }
  if (p.type === 'lines') {
    return { ...base, photo: String(p.photo), detail: num(p.detail, 0, 100, 60), thick: num(p.thick, 0, 100, 45), color: hex(p.color, '#111111'), crop: crop(p.crop), sign: cleanSign(p.sign) };
  }
  if (p.type === 'compare') {
    return { ...base, ref: String(p.ref), work: p.work ? String(p.work) : null, // your own work may not be added yet
      view: ['side', 'fade', 'wipe'].includes(p.view) ? p.view : 'fade', fade: num(p.fade, 0, 100, 50), wipe: num(p.wipe, 0, 100, 50), gray: !!p.gray, crops: { ref: crop(p.crops?.ref), work: crop(p.crops?.work) },
      align: placed(p.align), frames: { ref: placed(p.frames?.ref), work: placed(p.frames?.work) }, sign: cleanSign(p.sign) };
  }
  if (p.type === 'collage' && Array.isArray(p.tiles) && p.tiles.length >= 1 && p.tiles.length <= 9) {
    return { ...base, layout: Math.round(num(p.layout, 0, 99, 0)), bg: hex(p.bg, '#ffffff'),
      shape: ['1:1', '4:5', '9:16', '3:2', '16:9'].includes(p.shape) ? p.shape : '1:1',
      gap: num(p.gap, 0, 100, 25), round: num(p.round, 0, 100, 0),
      mode: p.mode === 'free' && p.tiles.every(t => t.box) ? 'free' : 'grid', out: crop(p.out), sign: cleanSign(p.sign),
      tiles: p.tiles.map(t => ({ photo: String(t.photo), zoom: num(t.zoom, 1, 5, 1), cx: num(t.cx, 0, 1, 0.5), cy: num(t.cy, 0, 1, 0.5),
        crop: crop(t.crop), box: box(t.box) })),
      texts: (Array.isArray(p.texts) ? p.texts : []).filter(t => typeof t?.text === 'string' && t.text.trim()).slice(0, 50).map(t => ({
        text: t.text.slice(0, 300), cx: num(t.cx, 0, 1, 0.5), cy: num(t.cy, 0, 1, 0.5), size: num(t.size, 0.015, 0.6, 0.1),
        color: hex(t.color, '#ffffff'), label: !!t.label,
        font: ['modern', 'serif', 'hand', 'poster', 'groovy'].includes(t.font) ? t.font : 'modern' })) };
  }
  throw new Error('bad project');
}

// Adds to what is here. If the same project is in both, the newer one stays.
// A signature already on this device stays too.
export async function importAll(file) {
  const data = JSON.parse(await file.text());
  if (data?.app !== 'picman' || data.version !== 1 || !Array.isArray(data.projects)) throw new Error('not a backup');
  // Read the whole file before writing, so a bad file changes nothing.
  const incoming = data.projects.map(raw => {
    const p = clean(raw);
    p.thumb = fromDataURL(raw.thumb);
    return [p, photoIds(p).map(id => [id, fromDataURL(raw.images[id])])];
  });
  let count = 0;
  for (const [p, photos] of incoming) {
    const have = await get(p.id);
    if (have && have.updated >= p.updated) continue;
    await put(p, photos);
    count++;
  }
  const mark = cleanMark(data.signature);
  return { count, signed: !!mark && !savedMark() && keepMark(mark) };
}
