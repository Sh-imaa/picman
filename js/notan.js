// Notan maths: photo -> brightness -> simplified -> a few flat tones -> clean shapes.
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
export function half(gray, w, h) {
  const hw = w >> 1, hh = h >> 1, out = new Uint8Array(hw * hh);
  for (let y = 0, i = 0; y < hh; y++) {
    for (let x = 0, j = y * 2 * w; x < hw; x++, i++, j += 2) out[i] = (gray[j] + gray[j + 1] + gray[j + w] + gray[j + w + 1] + 2) >> 2;
  }
  return out;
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

// Averages each pixel only with near ones of a similar tone in the guide, so
// edges stay crisp. The sums live in a coarse grid of x, y and tone (a bilateral
// grid), which keeps it quick. cell and range are the grid steps.
function flatten(gray, guide, w, h, cell, range) {
  const gw = Math.ceil(w / cell) + 3, gh = Math.ceil(h / cell) + 3, gd = Math.ceil(256 / range) + 3;
  const X = 2, Y = X * gw, Z = Y * gh;
  let grid = new Float32Array(Z * gd), spare = new Float32Array(Z * gd);
  for (let y = 0, i = 0; y < h; y++) {
    const row = Math.floor(y / cell + 1.5) * Y;
    for (let x = 0; x < w; x++, i++) {
      const at = (guide[i] / range + 1.5 | 0) * Z + row + (x / cell + 1.5 | 0) * X;
      grid[at] += gray[i];
      grid[at + 1]++;
    }
  }
  for (const s of [X, Y, Z]) {
    for (let i = s; i < grid.length - s; i++) spare[i] = grid[i - s] + 2 * grid[i] + grid[i + s];
    [grid, spare] = [spare, grid];
  }
  const out = new Float32Array(gray.length);
  for (let y = 0, i = 0; y < h; y++) {
    const fy = y / cell + 1, y0 = Math.floor(fy), v = fy - y0, row = y0 * Y;
    for (let x = 0; x < w; x++, i++) {
      const fx = x / cell + 1, x0 = fx | 0, u = fx - x0;
      const fz = guide[i] / range + 1, z0 = fz | 0, t = fz - z0;
      const a = z0 * Z + row + x0 * X, b = a + Y, c = a + Z, d = c + Y, q = 1 - u;
      const ka = (1 - v) * (1 - t), kb = v * (1 - t), kc = (1 - v) * t, kd = v * t;
      const n = q * (ka * grid[a + 1] + kb * grid[b + 1] + kc * grid[c + 1] + kd * grid[d + 1])
        + u * (ka * grid[a + 3] + kb * grid[b + 3] + kc * grid[c + 3] + kd * grid[d + 3]);
      const sum = q * (ka * grid[a] + kb * grid[b] + kc * grid[c] + kd * grid[d])
        + u * (ka * grid[a + 2] + kb * grid[b + 2] + kc * grid[c + 2] + kd * grid[d + 2]);
      out[i] = n > 1e-4 ? sum / n : guide[i];
    }
  }
  return out;
}

// How much to simplify, from 1 (a few bold shapes) down to 0.15. Never 0: speckle is not notan.
const lessOf = p => 1 - 0.85 * p.detail / 100;

// The brightness map that gets split into tones.
// All sizes are relative to picture size, so quick and full versions match.
export function smooth(gray, w, h, p) {
  const long = Math.max(w, h), out = new Uint8Array(gray.length);
  if (isOld(p)) {
    const r = Math.round((p.simplify / 100) * 0.02 * long);
    if (!r) return gray;
    const a = blur(gray, w, h, r, 3);
    for (let i = 0; i < out.length; i++) out[i] = a[i] + 0.5;
    return out;
  }
  // Blur away texture smaller than the chosen detail, then bring the real
  // edges of what is left back from the photo (a "rolling guidance" filter).
  const less = lessOf(p), unit = long / 1000;
  let a = blur(gray, w, h, (less ** 1.5 * 10 + 0.6) * unit, 2);
  for (let pass = 0; pass < 2; pass++) a = flatten(gray, a, w, h, (5 + less * 9) * unit, 11 + less * 9);
  // Take off part of the slow change in light across the picture, so one split
  // can suit both its bright side and its dim side.
  const near = blur(a, w, h, 0.12 * long, 2);
  let mean = 0;
  for (let i = 0; i < near.length; i++) mean += near[i] / near.length;
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, a[i] - 0.4 * (near[i] - mean) + 0.5));
  return out;
}

export function histogram(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  return hist;
}

// Multi-level Otsu: the splits that separate the tone groups best.
// best[b] is the top score for the bins before b, adding one tone at a time.
export function autoCuts(hist, p) {
  if (p.tones === 2 && !isOld(p)) return [balancedCut(hist)];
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

// One split for two tones: the same idea, but leaning to an even share of light
// and dark, so a picture is not nearly all black or all white without good reason.
function balancedCut(hist) {
  let all = 0, sum = 0, n = 0, s = 0, best = -1, cut = 128;
  hist.forEach((k, v) => { all += k; sum += k * v; });
  for (let v = 1; v < 256; v++) {
    n += hist[v - 1];
    s += hist[v - 1] * (v - 1);
    if (!n || n === all) continue;
    const share = n / all, gap = (sum - s) / (all - n) - s / n, t = (share * (1 - share)) ** 1.2 * gap * gap;
    if (t > best) { best = t; cut = v; }
  }
  return cut;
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

// The tone of each pixel, 0 for the darkest, tidied into shapes you could cut from paper.
export function shapes(smooth, w, h, p) {
  const { cuts } = p, top = cuts.length, tone = new Uint8Array(smooth.length);
  const step = Uint8Array.from({ length: 256 }, (_, v) => cuts.filter(c => v >= c).length);
  for (let i = 0; i < tone.length; i++) tone[i] = step[smooth[i]];
  if (isOld(p)) return tone;
  const long = Math.max(w, h), less = lessOf(p);

  // Between dark and light there is always a thin line of grey. It is only the
  // edge, not a tone of its own, so give it to the shapes on either side.
  if (top > 1) {
    const mark = wide(tone, w, h, 0.004 * long);
    for (let i = 0; i < tone.length; i++) if (tone[i] && tone[i] < top && !mark[i]) tone[i] = GONE;
    fill(tone, w, h);
  }

  // Drop small islands and holes. Faint ones go first: a pixel close to the split
  // counts for less, so a small shape stays only if the photo shows it clearly.
  // Scratches go too, because only parts with some width count at all.
  const least = 0.005 * 10 ** (-1.8 * (1 - less)) * tone.length, CLEAR = 20;
  const body = wide(tone, w, h, 0.0018 * long), seen = new Uint8Array(tone.length), list = new Int32Array(tone.length);
  const weight = Array.from({ length: top + 1 }, (_, t) => Float32Array.from({ length: 256 }, (_, v) =>
    Math.max(0, Math.min(CLEAR, t ? v - cuts[t - 1] : CLEAR, t < top ? cuts[t] - v : CLEAR)) / CLEAR));
  const out = tone.slice();
  for (let start = 0; start < tone.length; start++) {
    if (seen[start]) continue;
    const t = tone[start];
    let end = 1, size = 0;
    list[0] = start;
    seen[start] = 1;
    for (let at = 0; at < end; at++) {
      const i = list[at], x = i % w;
      if (body[i]) size += weight[t][smooth[i]];
      if (x && !seen[i - 1] && tone[i - 1] === t) { seen[i - 1] = 1; list[end++] = i - 1; }
      if (x < w - 1 && !seen[i + 1] && tone[i + 1] === t) { seen[i + 1] = 1; list[end++] = i + 1; }
      if (i >= w && !seen[i - w] && tone[i - w] === t) { seen[i - w] = 1; list[end++] = i - w; }
      if (i + w < tone.length && !seen[i + w] && tone[i + w] === t) { seen[i + w] = 1; list[end++] = i + w; }
    }
    // Never drop the last shape, or a plain photo would have nothing left.
    if (size < least && end < tone.length / 2) for (let at = 0; at < end; at++) out[list[at]] = GONE;
  }
  fill(out, w, h);
  return out;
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
export function paint(canvas, tone, w, h, p, W = w, H = h) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(W, H), top = p.tones - 1;
  const bytes = new Uint8Array(4), word = new Uint32Array(bytes.buffer), px = new Uint32Array(img.data.buffer);
  // MIX steps from each tone to the next, for the pixels an outline runs through.
  const MIX = isOld(p) ? 1 : 32, [from, to] = p.invert ? [p.light, p.dark] : [p.dark, p.light], a = rgb(from), b = rgb(to);
  const lut = Uint32Array.from({ length: top * MIX + 1 }, (_, k) => {
    bytes.set([...a.map((x, i) => Math.round(x + (b[i] - x) * (k / (top * MIX)))), 255]);
    return word[0];
  });
  if (isOld(p)) for (let i = 0; i < px.length; i++) px[i] = lut[tone[i]];
  else {
    const level = new Float32Array(W * H), r = (0.001 + 0.002 * lessOf(p)) * Math.max(w, h);
    // Blurring a shape and taking the halfway line rounds off its jagged outline.
    // The line falls between pixels, so a bigger picture gets a finer outline.
    const sharp = (2 * r + 1) * (W / w) / 1.2;
    const cols = Array.from({ length: W }, (_, x) => Math.max(0, Math.min(w - 1, (x + 0.5) * w / W - 0.5)));
    const left = Uint16Array.from(cols), right = left.map(x => Math.min(w - 1, x + 1)), part = Float32Array.from(cols, (x, i) => x - left[i]);
    for (let t = 1; t <= top; t++) {
      const f = blur(tone.map(v => v >= t), w, h, r, 2);
      for (let y = 0, i = 0; y < H; y++) {
        const fy = Math.max(0, Math.min(h - 1, (y + 0.5) * h / H - 0.5)), y0 = fy | 0, v = fy - y0;
        const row = y0 * w, below = Math.min(h - 1, y0 + 1) * w;
        for (let x = 0; x < W; x++, i++) {
          const x0 = left[x], x1 = right[x], u = part[x];
          const at = (f[row + x0] * (1 - u) + f[row + x1] * u) * (1 - v) + (f[below + x0] * (1 - u) + f[below + x1] * u) * v;
          level[i] += Math.max(0, Math.min(1, (at - 0.5) * sharp + 0.5));
        }
      }
    }
    for (let i = 0; i < px.length; i++) px[i] = lut[level[i] * MIX + 0.5 | 0];
  }
  ctx.putImageData(img, 0, 0);
}
