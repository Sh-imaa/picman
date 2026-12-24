// Line drawing maths: photo -> brightness -> ridges along the edges -> smooth strokes.
// The strokes are vectors in units of the picture's longest side, so they are found
// once per photo, the sliders only redraw them, and the saved picture matches the preview.

export const LOOK = 1200;    // longest side used to find the strokes, in pixels
const FAINT = 0.006;  // weakest edge a stroke can follow
const CLEAR = 0.012;  // an edge at least this strong starts a stroke

const blank = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

// Red, green and blue shares of brightness: as the eye sees it, reds darker, reds lighter.
const MIXES = [[54, 183, 19], [-10, 230, 36], [150, 80, 26]];
const mixed = (px, j, [r, g, b]) => Math.max(0, Math.min(255, (px[j] * r + px[j + 1] * g + px[j + 2] * b) >> 8));

// A red apple among green leaves can be equally bright, and its outline would be lost.
// So count which mix keeps the most of the photo's colour edges.
function bestMix(px, w, h) {
  const kept = [0, 0, 0], gap = 4;
  for (let y = 0; y < h - gap; y += 3) for (let x = 0; x < w - gap; x += 3) {
    const i = (y * w + x) * 4;
    for (const j of [i + gap * 4, i + gap * w * 4]) {
      const step = Math.max(Math.abs(px[i] - px[j]), Math.abs(px[i + 1] - px[j + 1]), Math.abs(px[i + 2] - px[j + 2]));
      if (step > 40) MIXES.forEach((m, k) => { kept[k] += Math.min(1, Math.abs(mixed(px, i, m) - mixed(px, j, m)) / (step * 0.5)); });
    }
  }
  kept[0] *= 1.1; // change it only when that clearly helps
  return MIXES[kept.indexOf(Math.max(...kept))];
}

// Brightness on a log scale, so edges in the shade count as much as edges in the sun.
function brightness(canvas) {
  const { width: w, height: h } = canvas;
  const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, mix = bestMix(px, w, h);
  const lut = Float32Array.from({ length: 256 }, (_, v) => Math.log((v + 45) / 300));
  const out = new Float32Array(w * h);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = lut[mixed(px, j, mix)];
  return out;
}

function blur(src, w, h, sigma) {
  const r = Math.ceil(sigma * 2.5), kernel = Array.from({ length: r + 1 }, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma)));
  const total = kernel.reduce((sum, k) => sum + 2 * k, -1);
  for (let i = 0; i <= r; i++) kernel[i] /= total;
  const half = new Float32Array(src.length), out = new Float32Array(src.length), row = new Float32Array(w + 2 * r);
  for (let y = 0; y < h; y++) {
    const at = y * w;
    row.set(src.subarray(at, at + w), r);
    row.fill(src[at], 0, r);
    row.fill(src[at + w - 1], w + r);
    for (let x = 0; x < w; x++) {
      let sum = row[x + r] * kernel[0];
      for (let k = 1; k <= r; k++) sum += (row[x + r - k] + row[x + r + k]) * kernel[k];
      half[at + x] = sum;
    }
  }
  // Whole rows at a time going down, which is much quicker than one column at a time.
  for (let y = 0; y < h; y++) {
    const at = y * w;
    for (let k = 0; k <= r; k++) {
      const up = Math.max(0, y - k) * w, down = Math.min(h - 1, y + k) * w, part = k ? kernel[k] : kernel[0] / 2;
      for (let x = 0; x < w; x++) out[at + x] += (half[up + x] + half[down + x]) * part;
    }
  }
  return out;
}

// Guided filter: flattens grain and faint texture, and keeps real edges sharp.
function calm(v, w, h, sigma, eps) {
  const n = v.length, sq = new Float32Array(n);
  for (let i = 0; i < n; i++) sq[i] = v[i] * v[i];
  const mean = blur(v, w, h, sigma), a = blur(sq, w, h, sigma), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const vary = Math.max(0, a[i] - mean[i] * mean[i]);
    a[i] = vary / (vary + eps);
    b[i] = mean[i] * (1 - a[i]);
  }
  const ma = blur(a, w, h, sigma), mb = blur(b, w, h, sigma);
  for (let i = 0; i < n; i++) sq[i] = ma[i] * v[i] + mb[i];
  return sq;
}

// The direction an edge runs at each pixel, averaged with its neighbours, and how
// much those agree: 1 on a clean edge, near 0 in grain and leaves.
function directions(v, w, h, sigma) {
  const n = v.length, agree = new Float32Array(n);
  let xx = new Float32Array(n), xy = new Float32Array(n), yy = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, gx = v[i + 1] - v[i - 1], gy = v[i + w] - v[i - w];
    xx[i] = gx * gx;
    xy[i] = gx * gy;
    yy[i] = gy * gy;
  }
  [xx, xy, yy] = [xx, xy, yy].map(t => blur(t, w, h, sigma));
  for (let i = 0; i < n; i++) {
    const p = xx[i] - yy[i], q = 2 * xy[i], size = Math.sqrt(p * p + q * q);
    agree[i] = size / (xx[i] + yy[i] + 1e-9);
    // Half the angle of (p, q), turned a quarter.
    const c = size ? p / size : 1;
    xx[i] = Math.sqrt(Math.max(0, (1 - c) / 2)) * (q > 0 ? -1 : 1);
    yy[i] = Math.sqrt((1 + c) / 2);
  }
  return [xx, yy, agree];
}

// Averages along the edge direction, which joins broken edges and wipes out speckle.
function alongEdges(d, tx, ty, w, h, reach) {
  const out = new Float32Array(d.length), weight = Float32Array.from({ length: reach + 1 }, (_, k) => Math.exp(-2 * (k / reach) ** 2));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    // Skip the light side of edges, and flat areas with nothing near to join up.
    if (d[i] < -FAINT) continue;
    if (d[i] < FAINT / 3 && x > 4 && y > 4 && x < w - 5 && y < h - 5) {
      const step = Math.round(ty[i] * 4) * w + Math.round(tx[i] * 4);
      if (d[i + step] < FAINT / 3 && d[i - step] < FAINT / 3) continue;
    }
    let sum = d[i], total = 1;
    for (const way of [1, -1]) {
      let px = x, py = y, dx = tx[i] * way, dy = ty[i] * way;
      for (let k = 1; k <= reach; k++) {
        px += dx;
        py += dy;
        const qx = Math.round(px), qy = Math.round(py);
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) break;
        const j = qy * w + qx, turn = tx[j] * dx + ty[j] * dy < 0 ? -1 : 1;
        dx = tx[j] * turn;
        dy = ty[j] * turn;
        sum += d[j] * weight[k];
        total += weight[k];
      }
    }
    out[i] = sum / total;
  }
  return out;
}

// Follows the crest of each ridge from its strongest point outwards.
function trace(d, tx, ty, agree, w, h) {
  const FREE = 1, USED = 2, n = d.length, state = new Uint8Array(n), shift = new Float32Array(n), seeds = [];
  const at = (x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + w] * (1 - fx) + d[i + w + 1] * fx) * fy;
  };
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, v = d[i];
    if (v < FAINT) continue;
    const a = at(x - ty[i], y + tx[i]), b = at(x + ty[i], y - tx[i]);
    if (v < a || v < b) continue;
    state[i] = FREE;
    shift[i] = (b - a) / (2 * (2 * v - a - b) || 1); // the true crest is between pixels
    if (v >= CLEAR) seeds.push(i);
  }
  seeds.sort((a, b) => d[b] - d[a]);

  // The best unused crest pixel ahead. Looks a little further when there is a gap.
  const next = (i, dx, dy) => {
    const x = i % w, y = (i - x) / w;
    for (const [near, far] of [[0.5, 1.9], [1.9, 4.5], [4.5, 8]]) {
      const r = Math.ceil(far);
      let best = -1, top = 0;
      for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
        const len = Math.hypot(ox, oy), qx = x + ox, qy = y + oy;
        if (len < near || len >= far || qx < 2 || qy < 2 || qx >= w - 2 || qy >= h - 2) continue;
        const j = qy * w + qx;
        if (!state[j]) continue;
        const ahead = (ox * dx + oy * dy) / len, same = Math.abs(tx[j] * dx + ty[j] * dy);
        if (ahead < (far < 2 ? 0.6 : 0.9) || same < (far < 2 ? 0.5 : 0.85)) continue;
        const score = d[j] * ahead * same / len;
        if (score > top) { top = score; best = j; }
      }
      if (best >= 0) return best;
    }
    return -1;
  };

  const walk = (from, way) => {
    const path = [];
    let i = from, dx = tx[i] * way, dy = ty[i] * way;
    for (;;) {
      const j = next(i, dx, dy);
      if (j < 0) break;
      path.push(j);
      if (state[j] === USED) break; // touches a stroke that is already there
      const turn = tx[j] * dx + ty[j] * dy < 0 ? -1 : 1;
      dx = tx[j] * turn;
      dy = ty[j] * turn;
      // Take the crest pixels beside this step too, so nothing is drawn twice.
      state[i] = state[j] = USED;
      for (const o of [1, -1, w, -w]) if (state[i + o] === FREE && Math.abs(tx[i + o] * dx + ty[i + o] * dy) > 0.8) state[i + o] = 0;
      i = j;
    }
    return path;
  };

  const strokes = [], L = Math.max(w, h);
  for (const seed of seeds) {
    if (state[seed] !== FREE) continue;
    state[seed] = USED;
    const path = [...walk(seed, -1).reverse(), seed, ...walk(seed, 1)];
    if (path.length < 6) continue;
    strokes.push(tidy(path, d, tx, ty, agree, shift, w, L));
  }
  return strokes;
}

// Pixel steps -> an even, smooth curve, with how strong the edge is along it.
function tidy(path, d, tx, ty, agree, shift, w, L) {
  let pts = path.map(i => {
    const x = i % w, s = Math.max(-0.5, Math.min(0.5, shift[i]));
    return [x + 0.5 + ty[i] * s, (i - x) / w + 0.5 - tx[i] * s, d[i]];
  });
  const loop = pts.length > 12 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 4, n = pts.length;
  for (let pass = 0; pass < 18; pass++) {
    pts = pts.map((p, i) => {
      if (!loop && (!i || i === n - 1)) return p;
      const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
      return [0, 1, 2].map(k => (a[k] + 2 * p[k] + b[k]) / 4);
    });
  }
  let len = 0, power = 0;
  for (let i = 1; i < n; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  for (const i of path) power += (d[i] * agree[i] ** 1.5) / n;
  const kept = pts.filter((_, i) => i % 3 === 0 || i === n - 1);
  if (loop) kept.push(kept[0]);
  return { pts: kept.map(([x, y, v]) => [x / L, y / L, v]), loop, len: len / L, score: power * Math.min(1, len / L / 0.06) ** 0.8 };
}

// Finds every stroke worth drawing, the most important first.
export function findLines(photo) {
  const k = LOOK / Math.max(photo.width, photo.height);
  const w = Math.max(8, Math.round(photo.width * k)), h = Math.max(8, Math.round(photo.height * k)), c = blank(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, 0, 0, w, h);
  const v = calm(brightness(c), w, h, 3, 0.004);
  const fine = blur(v, w, h, 1.5), wide = blur(v, w, h, 2.6);
  const [tx, ty, agree] = directions(fine, w, h, 3);
  for (let i = 0; i < v.length; i++) wide[i] -= fine[i]; // above zero on the dark side of an edge
  const all = trace(alongEdges(wide, tx, ty, w, h, 9), tx, ty, agree, w, h).sort((a, b) => b.score - a.score);
  // Leave out grain, but keep faint strokes when the whole photo is faint.
  const strokes = all.filter(s => s.score >= Math.min(0.0035, all[0].score * 0.08));
  // How much of all the line in the picture has been drawn before each stroke, 0 to 1.
  const total = strokes.reduce((sum, s) => sum + s.len, 0);
  let sum = 0;
  for (const s of strokes) { s.before = sum / total; sum += s.len; }
  return strokes;
}

// detail and thick are 0 to 100.
export function drawLines(canvas, strokes, w, h, { detail, thick, color }) {
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d'), L = Math.max(w, h);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = color;
  const share = 0.1 + (0.9 * detail) / 100, pen = 0.0006 * 9 ** (thick / 100) * L;
  for (const s of strokes) {
    if (s.before >= share) break;
    ribbon(ctx, s, L, pen);
  }
}

// One stroke as an outline: a little wider where the edge is strong, thin at the ends.
function ribbon(ctx, { pts, loop }, L, pen) {
  const n = pts.length, left = [], right = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], [x, y, v] = pts[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const end = loop ? 1 : Math.min(1, 0.35 + Math.min(i, n - 1 - i) * 0.16);
    const half = (pen / 2) * end * (0.6 + 0.7 * Math.min(1, v / 0.08));
    left.push([x * L - (dy / len) * half, y * L + (dx / len) * half]);
    right.push([x * L + (dy / len) * half, y * L - (dx / len) * half]);
  }
  const edge = side => {
    for (let i = 1; i < n - 1; i++) {
      ctx.quadraticCurveTo(...side[i], (side[i][0] + side[i + 1][0]) / 2, (side[i][1] + side[i + 1][1]) / 2);
    }
    ctx.lineTo(...side[n - 1]);
  };
  ctx.beginPath();
  ctx.moveTo(...left[0]);
  edge(left);
  right.reverse();
  ctx.lineTo(...right[0]);
  edge(right);
  ctx.fill();
}
