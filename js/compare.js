// Compare geometry and drawing: a reference photo, and the artist's own work laid over it.
// Moves are fractions of the reference's longest side, so preview and saved picture match.

export const START = { x: 0, y: 0, scale: 1, angle: 0 };
export const MAX_ANGLE = 20, MIN_SCALE = 0.2, MAX_SCALE = 5;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const GAP = 0.03;

export const limit = a => ({
  x: clamp(a.x, -1, 1), y: clamp(a.y, -1, 1),
  scale: clamp(a.scale, MIN_SCALE, MAX_SCALE), angle: clamp(a.angle, -MAX_ANGLE, MAX_ANGLE),
});

// At scale 1 the work just fits inside the reference.
const fitScale = (ref, work) => Math.min(ref.width / work.width, ref.height / work.height);

// Upright photos go next to each other, wide ones under each other, so both stay large.
function sides(ref, work) {
  const a = ref.width / ref.height, b = work.width / work.height;
  if (a + b < 2.2) return { w: a + b + GAP, h: 1, ref: [0, 0, a, 1], work: [a + GAP, 0, b, 1] };
  return { w: 1, h: 1 / a + 1 / b + GAP, ref: [0, 0, 1, 1 / a], work: [0, 1 / a + GAP, 1, 1 / b] };
}

export function sizeFor(p, ref, work, long) {
  const { w, h } = work && p.view === 'side' ? sides(ref, work) : { w: ref.width, h: ref.height };
  const k = long / Math.max(w, h);
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

export function draw(ctx, p, W, H, ref, work) {
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  if (work && p.view === 'side') {
    const s = sides(ref, work), k = W / s.w;
    ctx.drawImage(ref, ...s.ref.map(v => v * k));
    ctx.drawImage(work, ...s.work.map(v => v * k));
  } else {
    ctx.drawImage(ref, 0, 0, W, H);
    if (work) {
      const L = Math.max(W, H), s = fitScale(ref, work) * p.align.scale * (W / ref.width);
      ctx.save();
      if (p.view === 'wipe') {
        ctx.beginPath();
        ctx.rect((W * p.wipe) / 100, 0, W, H);
        ctx.clip();
      } else ctx.globalAlpha = p.fade / 100;
      ctx.translate(W / 2 + p.align.x * L, H / 2 + p.align.y * L);
      ctx.rotate((p.align.angle * Math.PI) / 180);
      ctx.scale(s, s);
      ctx.drawImage(work, -work.width / 2, -work.height / 2);
      ctx.restore();
    }
  }
  if (p.gray) { // blending with grey keeps the brightness and drops the colour
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  }
  if (work && p.view === 'wipe' && p.wipe > 0 && p.wipe < 100) {
    const t = Math.max(1, Math.max(W, H) * 0.003);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect((W * p.wipe) / 100 - t / 2, 0, t, H);
  }
  ctx.restore();
}

// Where the two photos trade places, keep them lined up as they were.
export function swapped(align, ref, work) {
  const a = (-align.angle * Math.PI) / 180, s = fitScale(ref, work) * align.scale;
  const x = (-align.x * Math.max(ref.width, ref.height)) / s, y = (-align.y * Math.max(ref.width, ref.height)) / s;
  const L = Math.max(work.width, work.height);
  return limit({
    x: (x * Math.cos(a) - y * Math.sin(a)) / L, y: (x * Math.sin(a) + y * Math.cos(a)) / L,
    scale: 1 / s / fitScale(work, ref), angle: -align.angle,
  });
}
