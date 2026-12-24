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

// Scale from photo pixels to canvas pixels; also keeps the photo covering its cell.
export function fit(tile, img, r) {
  const s = Math.max(r.w / img.width, r.h / img.height) * tile.zoom;
  const hx = r.w / s / img.width / 2, hy = r.h / s / img.height / 2;
  tile.cx = Math.min(1 - hx, Math.max(hx, tile.cx));
  tile.cy = Math.min(1 - hy, Math.max(hy, tile.cy));
  return { s, hx, hy };
}

function roundPath(ctx, { x, y, w, h }, rad) {
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function drawTile(ctx, p, tile, img, r) {
  const { hx, hy } = fit(tile, img, r);
  ctx.save();
  roundPath(ctx, r, (p.round / 200) * Math.min(r.w, r.h));
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (tile.cx - hx) * img.width, (tile.cy - hy) * img.height,
    2 * hx * img.width, 2 * hy * img.height, r.x, r.y, r.w, r.h);
  ctx.restore();
}

// getImage may be async, so a full-size export can hold one photo in memory at a time.
export async function render(p, long, getImage) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = sizeFor(p.shape, long);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const cells = cellsFor(p);
  for (let i = 0; i < p.tiles.length; i++) {
    const img = await getImage(p.tiles[i]);
    drawTile(ctx, p, p.tiles[i], img, rectFor(cells[i], canvas.width, canvas.height, p.gap));
  }
  return canvas;
}
