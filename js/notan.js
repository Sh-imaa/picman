// Notan maths: photo -> brightness -> strokes that follow the form -> a few flat tones.
// Work saved before the Detail slider has no p.detail. It keeps the old maths
// (blur, then plain cuts), so it looks the same when opened again.

export const isOld = p => p.detail == null;

// Light as the eye sees it (CIE L*), so strong reds and blues do not turn black.
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i < 11 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const LIGHTNESS = Uint8Array.from({ length: 4097 }, (_, i) => {
  const y = i / 4096;
  return 2.55 * (y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y) + 0.5;
});

export function toGray(canvas, p) {
  const { width: w, height: h } = canvas;
  const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = isOld(p) ? (px[j] * 54 + px[j + 1] * 183 + px[j + 2] * 19) >> 8
      : LIGHTNESS[(LINEAR[px[j]] * 0.2126 + LINEAR[px[j + 1]] * 0.7152 + LINEAR[px[j + 2]] * 0.0722) * 4096 + 0.5 | 0];
  }
  return gray;
}

// Half-size copy, for quick updates while a slider moves.
export function half({ base, edge, w, h }) {
  const hw = w >> 1, hh = h >> 1;
  const shrink = src => {
    const out = new Float32Array(hw * hh);
    for (let y = 0, i = 0; y < hh; y++) {
      for (let x = 0, j = y * 2 * w; x < hw; x++, i++, j += 2) out[i] = (src[j] + src[j + 1] + src[j + w] + src[j + w + 1]) / 4;
    }
    return out;
  };
  return { base: shrink(base), edge: shrink(edge), w: hw, h: hh };
}

// Average of the r neighbours on each side. r can be a fraction, so a small
// preview and a big export get the same blur.
function blur(gray, w, h, r, passes) {
  const a = Float32Array.from(gray), b = new Float32Array(gray.length);
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++) blurRow(a, b, y * w, w, r);
    blurDown(b, a, w, h, r);
  }
  return a;
}

function blurRow(src, dst, start, n, r) {
  const k = Math.floor(r), part = r - k, size = 2 * r + 1, end = start + n - 1;
  let sum = src[start] * (k + 1);
  for (let i = 1; i <= k; i++) sum += src[Math.min(start + i, end)];
  for (let i = start; i <= end; i++) {
    const next = src[Math.min(i + k + 1, end)];
    dst[i] = (sum + part * (next + src[Math.max(i - k - 1, start)])) / size;
    sum += next - src[Math.max(i - k, start)];
  }
}

// The same going down, a whole row at a time: much quicker than column by column.
function blurDown(src, dst, w, h, r) {
  const k = Math.floor(r), part = r - k, size = 2 * r + 1, sum = new Float64Array(w);
  const row = y => Math.max(0, Math.min(h - 1, y)) * w;
  for (let x = 0; x < w; x++) sum[x] = src[x] * (k + 1);
  for (let y = 1; y <= k; y++) for (let x = 0, i = row(y); x < w; x++) sum[x] += src[i + x];
  for (let y = 0; y < h; y++) {
    const out = y * w, next = row(y + k + 1), before = row(y - k - 1), drop = row(y - k);
    for (let x = 0; x < w; x++) {
      dst[out + x] = (sum[x] + part * (src[next + x] + src[before + x])) / size;
      sum[x] += src[next + x] - src[drop + x];
    }
  }
}

// Three passes come close to a soft, round (Gaussian) blur.
const soft = (src, w, h, sigma) => blur(src, w, h, (Math.sqrt(4 * sigma * sigma + 1) - 1) / 2, 3);

// Which way the form runs at each pixel: along the hair, the lips, the edge of a sleeve.
function direction(gray, w, h, unit) {
  const g = soft(gray, w, h, 1.2 * unit), n = g.length;
  let xx = new Float32Array(n), xy = new Float32Array(n), yy = new Float32Array(n);
  for (let y = 0, i = 0; y < h; y++) {
    const up = y ? -w : 0, down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++, i++) {
      const l = x ? -1 : 0, r = x < w - 1 ? 1 : 0;
      const gx = g[i + up + r] - g[i + up + l] + 2 * (g[i + r] - g[i + l]) + g[i + down + r] - g[i + down + l];
      const gy = g[i + down + l] - g[i + up + l] + 2 * (g[i + down] - g[i + up]) + g[i + down + r] - g[i + up + r];
      xx[i] = gx * gx; xy[i] = gx * gy; yy[i] = gy * gy;
    }
  }
  [xx, xy, yy] = [xx, xy, yy].map(v => soft(v, w, h, 4 * unit));
  const dir = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    const a = Math.atan2(2 * xy[i], xx[i] - yy[i]) / 2 + Math.PI / 2;
    dir[2 * i] = Math.cos(a);
    dir[2 * i + 1] = Math.sin(a);
  }
  return dir;
}

// Smooths both maps along the form only, like a brush stroke. Shapes get clean
// flowing outlines and pointed ends, and nothing is blurred across an edge.
function stroke(base, edge, dir, w, h, sigma) {
  const n = base.length, two = new Float32Array(2 * n), out = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) { two[2 * i] = base[i]; two[2 * i + 1] = edge[i]; }
  const STEP = 1.5, weights = Array.from({ length: Math.ceil((1.9 * sigma) / STEP) }, (_, k) => Math.exp(-(((k + 1) * STEP) ** 2) / (2 * sigma * sigma)));
  const right = w - 1.001, bottom = h - 1.001;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let a = two[2 * i], b = two[2 * i + 1], sum = 1;
      for (let way = -1; way <= 1; way += 2) {
        let fx = x, fy = y, dx = dir[2 * i] * way, dy = dir[2 * i + 1] * way;
        for (const weight of weights) {
          fx += dx * STEP; fy += dy * STEP;
          if (fx < 0 || fy < 0 || fx > right || fy > bottom) break;
          const x0 = fx | 0, y0 = fy | 0, u = fx - x0, v = fy - y0, p = 2 * (y0 * w + x0), q = p + 2 * w;
          const k00 = (1 - u) * (1 - v), k10 = u * (1 - v), k01 = (1 - u) * v, k11 = u * v;
          a += weight * (k00 * two[p] + k10 * two[p + 2] + k01 * two[q] + k11 * two[q + 2]);
          b += weight * (k00 * two[p + 1] + k10 * two[p + 3] + k01 * two[q + 1] + k11 * two[q + 3]);
          sum += weight;
          const at = 2 * ((fy + 0.5 | 0) * w + (fx + 0.5 | 0)), nx = dir[at], ny = dir[at + 1], turn = nx * dx + ny * dy < 0 ? -1 : 1;
          dx = nx * turn; dy = ny * turn;
        }
      }
      out[0][i] = a / sum;
      out[1][i] = b / sum;
    }
  }
  return out;
}

// What the tones are made from: base is the light and dark, edge is what the
// features add to it. This is the slow part, done once per photo. Detail only
// changes how much of edge is used. Sizes are relative to the picture.
export function smooth(gray, w, h, p) {
  const long = Math.max(w, h);
  if (isOld(p)) {
    const r = Math.round((p.simplify / 100) * 0.02 * long);
    return { base: r ? blur(gray, w, h, r, 3).map(v => v + 0.5 | 0) : gray, w, h };
  }
  // Take off a little of the slow change in light across the picture, so one
  // split suits both its bright side and its dim side.
  const unit = long / 1000, far = soft(gray, w, h, 0.12 * long), even = new Float32Array(gray.length);
  let mean = 0;
  for (let i = 0; i < far.length; i++) mean += far[i] / far.length;
  for (let i = 0; i < even.length; i++) even[i] = gray[i] - 0.25 * (far[i] - mean);
  const near = soft(even, w, h, 1.6 * unit), wide = soft(even, w, h, 2.56 * unit);
  for (let i = 0; i < wide.length; i++) wide[i] = near[i] - wide[i];
  const [base, edge] = stroke(near, wide, direction(gray, w, h, unit), w, h, 6.7 * unit);
  return { base, edge, w, h };
}

export function histogram({ base }) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < base.length; i++) hist[Math.max(0, Math.min(255, base[i] | 0))]++;
  return hist;
}

// Multi-level Otsu: the splits that separate the tone groups best.
// best[b] is the top score for the bins before b, adding one tone at a time.
export function autoCuts(hist, p) {
  const B = isOld(p) ? 64 : 128, size = 256 / B, P = new Float64Array(B + 1), S = new Float64Array(B + 1);
  for (let b = 0; b < B; b++) {
    let n = 0;
    for (let k = 0; k < size; k++) n += hist[b * size + k];
    P[b + 1] = P[b] + n;
    S[b + 1] = S[b] + n * b;
  }
  const score = (a, b) => {
    const n = P[b] - P[a], s = S[b] - S[a];
    return n ? (s * s) / n : 0;
  };
  let best = Array.from({ length: B + 1 }, (_, b) => score(0, b));
  const from = [];
  for (let k = 1; k < p.tones; k++) {
    const next = new Array(B + 1).fill(-1), cut = [];
    for (let b = k + 1; b <= B; b++) {
      for (let c = k; c < b; c++) {
        const t = best[c] + score(c, b);
        if (t > next[b] + 1e-6) { next[b] = t; cut[b] = c; }
      }
    }
    from.push(cut);
    best = next;
  }
  const cuts = [];
  for (let b = B; from.length;) cuts.unshift(b = from.pop()[b]);
  return cuts.map(c => c * size);
}

// ---- Clean shapes ----

const GONE = 255;

// Give every GONE pixel the tone of the nearest shape.
function fill(tone, w, h) {
  const queue = new Int32Array(tone.length);
  let end = 0;
  for (let i = 0; i < tone.length; i++) if (tone[i] !== GONE) queue[end++] = i;
  for (let at = 0; at < end; at++) {
    const i = queue[at], x = i % w, t = tone[i];
    if (x && tone[i - 1] === GONE) { tone[i - 1] = t; queue[end++] = i - 1; }
    if (x < w - 1 && tone[i + 1] === GONE) { tone[i + 1] = t; queue[end++] = i + 1; }
    if (i >= w && tone[i - w] === GONE) { tone[i - w] = t; queue[end++] = i - w; }
    if (i + w < tone.length && tone[i + w] === GONE) { tone[i + w] = t; queue[end++] = i + w; }
  }
}

// Works out distances inside each shape by sweeping down and back up: 3 a step
// sideways, 4 diagonally. "outside" is the distance a pixel of another tone gives.
const FAR = 250;
function sweep(dist, tone, w, h, outside) {
  for (const dir of [1, -1]) {
    const first = dir > 0 ? 0 : dist.length - 1, left = dir > 0 ? 0 : w - 1, right = w - 1 - left;
    for (let y = 0; y < h; y++) {
      for (let k = 0; k < w; k++) {
        const i = first + dir * (y * w + k), t = tone[i], x = left + dir * k, up = i - dir * w;
        let d = dist[i];
        if (x !== left) d = Math.min(d, (tone[i - dir] === t ? dist[i - dir] : outside) + 3);
        if (y) {
          d = Math.min(d, (tone[up] === t ? dist[up] : outside) + 3);
          if (x !== left) d = Math.min(d, (tone[up - dir] === t ? dist[up - dir] : outside) + 4);
          if (x !== right) d = Math.min(d, (tone[up + dir] === t ? dist[up + dir] : outside) + 4);
        }
        dist[i] = d;
      }
    }
  }
  return dist;
}

// 1 for pixels in a part of their shape at least about 2r wide, 0 in thin parts.
function wide(tone, w, h, r) {
  const edge = sweep(new Uint8Array(tone.length).fill(FAR), tone, w, h, 0);
  const core = sweep(edge.map(d => (d > 3 * r ? 0 : FAR)), tone, w, h, FAR);
  return core.map(d => +(d <= 3 * r + 3));
}

// The tone of each pixel, 0 for the darkest. near tells how far each pixel is from
// the outline of each tone, in pixels, for drawing smooth edges at any size.
export function shapes({ base, edge, w, h }, p) {
  const { cuts } = p, top = cuts.length, n = w * h, tone = new Uint8Array(n);
  const level = v => { let t = 0; while (t < top && v >= cuts[t]) t++; return t; };
  if (isOld(p)) {
    for (let i = 0; i < n; i++) tone[i] = level(base[i]);
    return { tone, w, h };
  }
  const long = Math.max(w, h), more = p.detail / 100, k = (top > 1 ? 12 : 30) * more ** 1.6, f = new Float32Array(n);
  for (let i = 0; i < n; i++) tone[i] = level(f[i] = base[i] + k * edge[i]);

  // Between dark and light there is always a thin line of grey. It is only the
  // edge, not a tone of its own, so give it to the shapes on either side.
  if (top > 1) {
    const mark = wide(tone, w, h, 0.003 * long);
    for (let i = 0; i < n; i++) if (tone[i] && tone[i] < top && !mark[i]) tone[i] = GONE;
    fill(tone, w, h);
  }

  // Drop specks.
  const least = 0.003 * 10 ** (-2.2 * more) * (top > 1 ? 2 : 1) * n, seen = new Uint8Array(n), list = new Int32Array(n), out = tone.slice();
  for (let start = 0; start < n; start++) {
    if (seen[start]) continue;
    const t = tone[start];
    let end = 1;
    list[0] = start;
    seen[start] = 1;
    for (let at = 0; at < end; at++) {
      const i = list[at], x = i % w;
      if (x && !seen[i - 1] && tone[i - 1] === t) { seen[i - 1] = 1; list[end++] = i - 1; }
      if (x < w - 1 && !seen[i + 1] && tone[i + 1] === t) { seen[i + 1] = 1; list[end++] = i + 1; }
      if (i >= w && !seen[i - w] && tone[i - w] === t) { seen[i - w] = 1; list[end++] = i - w; }
      if (i + w < n && !seen[i + w] && tone[i + w] === t) { seen[i + w] = 1; list[end++] = i + w; }
    }
    if (end < least) for (let at = 0; at < end; at++) out[list[at]] = GONE;
  }
  fill(out, w, h);
  return { tone: out, near: cuts.map((c, i) => (top > 1 ? roundOff(out, w, h, i + 1, long) : outline(f, out, w, h, c))), w, h };
}

// Two tones: the outline runs exactly where the split falls, so points stay pointed.
function outline(f, tone, w, h, cut) {
  const out = new Float32Array(f.length);
  for (let y = 0, i = 0; y < h; y++) {
    const up = y ? -w : 0, down = y < h - 1 ? w : 0;
    for (let x = 0; x < w; x++, i++) {
      const l = x ? -1 : 0, r = x < w - 1 ? 1 : 0, side = tone[i] ? 1 : -1, d = f[i] - cut, wrong = j => (f[j] >= cut) !== tone[j] > 0;
      // In and around a dropped speck there is no outline.
      if (wrong(i) || wrong(i + l) || wrong(i + r) || wrong(i + up) || wrong(i + down)) { out[i] = 2 * side; continue; }
      const gx = (f[i + r] - f[i + l]) / (r - l || 1), gy = (f[i + down] - f[i + up]) / ((down - up) / w || 1);
      out[i] = Math.max(-2, Math.min(2, d / (Math.sqrt(gx * gx + gy * gy) + 1e-3)));
    }
  }
  return out;
}

// More tones: blur the shape a little and take the halfway line.
function roundOff(tone, w, h, t, long) {
  const r = 0.0014 * long;
  return blur(tone.map(v => v >= t), w, h, r, 2).map(v => (v - 0.5) * (2 * r + 1));
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

// The colour of each of the 256 brightness values.
export function palette(p) {
  const [from, to] = p.invert ? [p.light, p.dark] : [p.dark, p.light];
  const a = rgb(from), b = rgb(to), out = [];
  for (let v = 0; v < 256; v++) {
    const t = p.cuts.filter(c => v >= c).length / (p.tones - 1);
    out.push(a.map((x, i) => Math.round(x + (b[i] - x) * t)));
  }
  return out;
}

// Draws the shapes at any size, W x H, with smooth outlines.
export function paint(canvas, { tone, near, w, h }, p, W = w, H = h) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(W, H), top = p.tones - 1;
  const bytes = new Uint8Array(4), word = new Uint32Array(bytes.buffer), px = new Uint32Array(img.data.buffer);
  // MIX steps from each tone to the next, for the pixels an outline runs through.
  const MIX = near ? 32 : 1, [from, to] = p.invert ? [p.light, p.dark] : [p.dark, p.light], a = rgb(from), b = rgb(to);
  const lut = Uint32Array.from({ length: top * MIX + 1 }, (_, k) => {
    bytes.set([...a.map((x, i) => Math.round(x + (b[i] - x) * (k / (top * MIX)))), 255]);
    return word[0];
  });
  if (!near) for (let i = 0; i < px.length; i++) px[i] = lut[tone[i]];
  else {
    const level = new Float32Array(W * H), scale = W / w;
    const cols = Array.from({ length: W }, (_, x) => Math.max(0, Math.min(w - 1, (x + 0.5) * w / W - 0.5)));
    const left = Uint16Array.from(cols), right = left.map(x => Math.min(w - 1, x + 1)), part = Float32Array.from(cols, (x, i) => x - left[i]);
    for (const f of near) {
      for (let y = 0, i = 0; y < H; y++) {
        const fy = Math.max(0, Math.min(h - 1, (y + 0.5) * h / H - 0.5)), y0 = fy | 0, v = fy - y0;
        const row = y0 * w, below = Math.min(h - 1, y0 + 1) * w;
        for (let x = 0; x < W; x++, i++) {
          const x0 = left[x], x1 = right[x], u = part[x];
          const at = (f[row + x0] * (1 - u) + f[row + x1] * u) * (1 - v) + (f[below + x0] * (1 - u) + f[below + x1] * u) * v;
          level[i] += Math.max(0, Math.min(1, at * scale + 0.5));
        }
      }
    }
    for (let i = 0; i < px.length; i++) px[i] = lut[level[i] * MIX + 0.5 | 0];
  }
  ctx.putImageData(img, 0, 0);
}
