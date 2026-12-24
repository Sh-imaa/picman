// Collage geometry and drawing. Cells are fractions of the picture (0 to 1).

export const MAX_TILES = 9;

// Photos per row, for each number of photos. Each also gets a columns version.
const SPLITS = {
  1: [[1]],
  2: [[2], [1, 1]],
  3: [[1, 2], [2, 1], [3]],
  4: [[2, 2], [1, 3], [3, 1], [1, 2, 1], [4]],
  5: [[2, 3], [3, 2], [1, 4], [1, 2, 2], [2, 1, 2]],
  6: [[3, 3], [1, 2, 3], [3, 2, 1], [2, 4], [1, 5]],
  7: [[2, 3, 2], [3, 4], [1, 3, 3], [2, 2, 3], [3, 1, 3]],
  8: [[4, 4], [3, 2, 3], [2, 3, 3], [1, 3, 4]],
  9: [[3, 3, 3], [4, 5], [2, 3, 4], [1, 4, 4], [4, 1, 4]],
};

export function layouts(n) {
  const out = [], seen = new Set();
  for (const split of SPLITS[n] || []) {
    // A photo alone on its row becomes the big one.
    const weights = split.map(k => (k === 1 && Math.max(...split) > 1 ? 1.6 : 1));
    const total = weights.reduce((a, b) => a + b);
    const rows = [];
    let y = 0;
    split.forEach((k, r) => {
      const h = weights[r] / total;
      for (let i = 0; i < k; i++) rows.push({ x: i / k, y, w: 1 / k, h });
      y += h;
    });
    const cols = rows.map(c => ({ x: c.y, y: c.x, w: c.h, h: c.w }));
    for (const cells of [rows, cols]) {
      const key = cells.map(c => [c.x, c.y, c.w, c.h].map(v => v.toFixed(3)).join()).sort().join('|');
      if (!seen.has(key)) { seen.add(key); out.push(cells); }
    }
  }
  return out;
}

export const cellsFor = p => {
  const all = layouts(p.tiles.length);
  return all[p.layout] || all[0] || [];
};

export function sizeFor(shape, long) {
  const [a, b] = shape.split(':').map(Number);
  return a >= b ? [long, Math.round((long * b) / a)] : [Math.round((long * a) / b), long];
}

export function rectFor(cell, W, H, gapSetting) {
  const gap = (gapSetting / 100) * 0.08 * Math.min(W, H);
  return {
    x: gap + cell.x * (W - gap), y: gap + cell.y * (H - gap),
    w: cell.w * (W - gap) - gap, h: cell.h * (H - gap) - gap,
  };
}

export const WHOLE = { x: 0, y: 0, w: 1, h: 1 };

// Scale from photo pixels to canvas pixels; also keeps the photo covering its cell.
// Only the cropped part of the photo counts. hx and hy are half the visible part of it.
export function fit(tile, img, r) {
  const cw = img.width * tile.crop.w, ch = img.height * tile.crop.h;
  const s = Math.max(r.w / cw, r.h / ch) * tile.zoom;
  const hx = r.w / s / cw / 2, hy = r.h / s / ch / 2;
  tile.cx = Math.min(1 - hx, Math.max(hx, tile.cx));
  tile.cy = Math.min(1 - hy, Math.max(hy, tile.cy));
  return { s, hx, hy };
}

// The part of the whole photo that shows, as fractions of it.
export function visible(tile, img, r) {
  const { hx, hy } = fit(tile, img, r), c = tile.crop;
  return { x: c.x + (tile.cx - hx) * c.w, y: c.y + (tile.cy - hy) * c.h, w: 2 * hx * c.w, h: 2 * hy * c.h };
}

// ---- Free placement ----
// Centres are fractions of the picture. Sizes are fractions of its longest side,
// so changing the shape moves things along without stretching them.

export const boxRect = (b, W, H) => {
  const L = Math.max(W, H);
  return { x: b.cx * W - (b.w * L) / 2, y: b.cy * H - (b.h * L) / 2, w: b.w * L, h: b.h * L };
};

export const rectBox = (r, W, H) => {
  const L = Math.max(W, H);
  return { cx: (r.x + r.w / 2) / W, cy: (r.y + r.h / 2) / H, w: r.w / L, h: r.h / L };
};

export const tileRect = (p, i, W, H, cells = cellsFor(p)) =>
  (p.mode === 'free' ? boxRect(p.tiles[i].box, W, H) : rectFor(cells[i], W, H, p.gap));

const edges = r => [[r.x, r.x + r.w / 2, r.x + r.w], [r.y, r.y + r.h / 2, r.y + r.h]];

// Lines that things can align to: picture edges and middle, and every other item.
export function targets(rects, W, H) {
  const out = [[0, W / 2, W], [0, H / 2, H]];
  for (const r of rects) edges(r).forEach((list, axis) => out[axis].push(...list));
  return out;
}

// Which target lines the rectangle is touching: [vertical lines, horizontal lines].
export const guidesFor = (r, lines) => edges(r).map((mine, axis) =>
  [...new Set(lines[axis].filter(t => mine.some(m => Math.abs(m - t) < 0.75)).map(Math.round))]);

// The small nudge that lines a moved rectangle up with the nearest target.
export function snapMove(r, lines, reach) {
  return edges(r).map((mine, axis) => {
    let best = 0, dist = reach;
    for (const t of lines[axis]) for (const m of mine) {
      if (Math.abs(t - m) < dist) { dist = Math.abs(t - m); best = t - m; }
    }
    return best;
  });
}

// Resizing from a corner: nudge the scale so that corner meets the nearest target.
export function snapScale(anchor, corner, k, lines, reach) {
  let best = k, dist = reach;
  for (const [axis, key] of [[0, 'x'], [1, 'y']]) {
    const span = corner[key] - anchor[key], now = anchor[key] + span * k;
    for (const t of lines[axis]) {
      const k2 = (t - anchor[key]) / span;
      if (k2 > 0 && Math.abs(t - now) < dist) { dist = Math.abs(t - now); best = k2; }
    }
  }
  return best;
}

// ---- Text ----

export const FONTS = {
  modern: ['Modern', '800', '"Bricolage"'], serif: ['Classic', '400', '"DM Serif"'], hand: ['Hand', '700', '"Caveat"'],
  poster: ['Poster', '400', '"Anton"'], groovy: ['Groovy', '400', '"Shrikhand"'],
};
export const fontCSS = (name, px) => `${FONTS[name][1]} ${px}px ${FONTS[name][2]}, system-ui, sans-serif`;
export const loadFonts = () => Promise.all(Object.keys(FONTS).map(f => document.fonts.load(fontCSS(f, 20)).catch(() => {})));

const LINE = 1.15, PAD = 0.28;
const dark = hex => [1, 3, 5].reduce((sum, i, n) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][n], 0) < 140;

export function textBox(ctx, t) {
  ctx.font = fontCSS(t.font, 100);
  const lines = t.text.split('\n');
  const w = Math.max(...lines.map(l => ctx.measureText(l).width)) / 100;
  return { cx: t.cx, cy: t.cy, w: Math.max(0.3, w + 2 * PAD) * t.size, h: (lines.length * LINE + PAD) * t.size };
}

export function drawText(ctx, t, W, H) {
  const px = t.size * Math.max(W, H), r = boxRect(textBox(ctx, t), W, H), lines = t.text.split('\n');
  ctx.save();
  if (t.label) {
    ctx.fillStyle = dark(t.color) ? '#ffffff' : '#111111';
    roundPath(ctx, r, Math.min(px * 0.22, r.h / 2));
    ctx.fill();
  }
  ctx.font = fontCSS(t.font, px);
  ctx.fillStyle = t.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = /[\u0590-\u08ff]/.test(t.text) ? 'rtl' : 'ltr';
  lines.forEach((l, i) => ctx.fillText(l, r.x + r.w / 2, r.y + px * (PAD / 2 + LINE * (i + 0.5))));
  ctx.restore();
}

// ---- Drawing ----

function roundPath(ctx, { x, y, w, h }, rad) {
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawTile(ctx, p, tile, img, r) {
  const v = visible(p.mode === 'free' ? { ...tile, zoom: 1, cx: 0.5, cy: 0.5 } : tile, img, r);
  ctx.save();
  roundPath(ctx, r, (p.round / 200) * Math.min(r.w, r.h));
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, v.x * img.width, v.y * img.height, v.w * img.width, v.h * img.height, r.x, r.y, r.w, r.h);
  ctx.restore();
}

export function drawAll(ctx, p, W, H, imageOf) {
  const cells = cellsFor(p);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, W, H);
  p.tiles.forEach((t, i) => drawTile(ctx, p, t, imageOf(t), tileRect(p, i, W, H, cells)));
  p.texts.forEach(t => drawText(ctx, t, W, H));
}

// getImage may be async, so a full-size export can hold one photo in memory at a time.
export async function render(p, long, getImage) {
  await loadFonts();
  const canvas = document.createElement('canvas');
  const [W, H] = [canvas.width, canvas.height] = sizeFor(p.shape, long);
  const ctx = canvas.getContext('2d'), cells = cellsFor(p);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < p.tiles.length; i++) {
    drawTile(ctx, p, p.tiles[i], await getImage(p.tiles[i]), tileRect(p, i, W, H, cells));
  }
  p.texts.forEach(t => drawText(ctx, t, W, H));
  return canvas;
}
