// Notan maths: photo -> brightness -> smoothed -> a few flat tones.

export function toGray(canvas) {
  const { width: w, height: h } = canvas;
  const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = (px[j] * 54 + px[j + 1] * 183 + px[j + 2] * 19) >> 8;
  }
  return gray;
}

function boxRow(src, dst, start, step, n, r) {
  const size = 2 * r + 1;
  const first = src[start], last = src[start + (n - 1) * step];
  let sum = first * (r + 1);
  for (let i = 1; i <= r; i++) sum += src[start + Math.min(i, n - 1) * step];
  for (let i = 0; i < n; i++) {
    dst[start + i * step] = sum / size;
    const add = i + r + 1, drop = i - r;
    sum += (add < n ? src[start + add * step] : last) - (drop >= 0 ? src[start + drop * step] : first);
  }
}

// Three box blurs are close to a Gaussian, and the cost does not depend on radius.
export function smooth(gray, w, h, simplify) {
  // Radius is relative to picture size, so preview and full-size export match.
  const r = Math.round((simplify / 100) * 0.02 * Math.max(w, h));
  if (!r) return gray;
  let a = Float32Array.from(gray), b = new Float32Array(gray.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) boxRow(a, b, y * w, 1, w, r);
    for (let x = 0; x < w; x++) boxRow(b, a, x, w, h, r);
  }
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < out.length; i++) out[i] = a[i] + 0.5;
  return out;
}

export function histogram(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  return hist;
}

// Multi-level Otsu on 64 bins: the splits that separate the tone groups best.
export function autoCuts(hist, tones) {
  const B = 64, P = new Float64Array(B + 1), S = new Float64Array(B + 1);
  for (let b = 0; b < B; b++) {
    let n = 0;
    for (let k = 0; k < 4; k++) n += hist[b * 4 + k];
    P[b + 1] = P[b] + n;
    S[b + 1] = S[b] + n * b;
  }
  const score = (a, b) => {
    const n = P[b] - P[a], s = S[b] - S[a];
    return n ? (s * s) / n : 0;
  };
  let best = -1, bestCuts = null;
  const search = (from, left, total, cuts) => {
    if (!left) {
      const t = total + score(from, B);
      if (t > best + 1e-6) { best = t; bestCuts = cuts; }
      return;
    }
    for (let c = from + 1; c <= B - left; c++) search(c, left - 1, total + score(from, c), [...cuts, c]);
  };
  search(0, tones - 1, 0, []);
  return bestCuts.map(c => c * 4);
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

export function paint(canvas, gray, w, h, p) {
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(w, h);
  const bytes = new Uint8Array(4), word = new Uint32Array(bytes.buffer);
  const lut = Uint32Array.from(palette(p), c => { bytes.set([...c, 255]); return word[0]; });
  const px = new Uint32Array(img.data.buffer);
  for (let i = 0; i < px.length; i++) px[i] = lut[gray[i]];
  ctx.putImageData(img, 0, 0);
}
