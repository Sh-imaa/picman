// Compare geometry and drawing: a reference photo, and the artist's own work laid over it.
// p.align places the work over the reference. p.frames places each photo in its own half
// when they are side by side. Moves are fractions of the longest side of the reference,
// or of that half, so preview and saved picture match.

export const START = { x: 0, y: 0, scale: 1, angle: 0 };
export const MAX_ANGLE = 20, MIN_SCALE = 0.2, MAX_SCALE = 5, MAX_MOVE = 3;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const GAP = 0.03;

export const limit = a => ({
  x: clamp(a.x, -MAX_MOVE, MAX_MOVE), y: clamp(a.y, -MAX_MOVE, MAX_MOVE),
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

// The part of a W by H picture that holds the reference or the work.
export function place(p, ref, work, W, H, which) {
  if (!work || p.view !== 'side') return { x: 0, y: 0, w: W, h: H };
  const s = sides(ref, work), k = W / s.w, [x, y, w, h] = s[which].map(v => v * k);
  return { x, y, w, h };
}

// Follows the fingers: from and to are their middle { x, y } measured from the centre,
// k is how far they spread and turn how many degrees they twisted.
export function moved(was, from, to, k = 1, turn = 0) {
  const { scale, angle } = limit({ ...was, scale: was.scale * k, angle: was.angle + turn });
  const s = scale / was.scale, a = ((angle - was.angle) * Math.PI) / 180, x = (was.x - from.x) * s, y = (was.y - from.y) * s;
  return { x: to.x + x * Math.cos(a) - y * Math.sin(a), y: to.y + x * Math.sin(a) + y * Math.cos(a), scale, angle };
}

// Leaves enough of a photo inside its space to see it and take hold of it.
export function keep(a, space, img) {
  a = limit(a);
  const L = Math.max(space.w, space.h), s = Math.min(space.w / img.width, space.h / img.height) * a.scale;
  const reach = (room, size) => ((room + size) / 2 - Math.min(room, size) * 0.3) / L;
  const x = reach(space.w, img.width * s), y = reach(space.h, img.height * s);
  return { ...a, x: clamp(a.x, -x, x), y: clamp(a.y, -y, y) };
}

function drawFramed(ctx, img, r, a) {
  const L = Math.max(r.w, r.h), w = r.w * a.scale, h = r.h * a.scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.translate(r.x + r.w / 2 + a.x * L, r.y + r.h / 2 + a.y * L);
  ctx.rotate((a.angle * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
}

export function draw(ctx, p, W, H, ref, work, quality = 'high') {
  ctx.save();
  ctx.imageSmoothingQuality = quality;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  if (work && p.view === 'side') {
    drawFramed(ctx, ref, place(p, ref, work, W, H, 'ref'), p.frames.ref);
    drawFramed(ctx, work, place(p, ref, work, W, H, 'work'), p.frames.work);
  } else {
    ctx.drawImage(ref, 0, 0, W, H);
    if (work) {
      const L = Math.max(W, H), s = fitScale(ref, work) * p.align.scale * (W / ref.width);
      ctx.save();
      if (p.view === 'wipe') {
        ctx.beginPath();
        ctx.rect((W * p.wipe) / 100, 0, W, H);
        ctx.clip();
      } else {
        // Where the work does not reach, the reference fades to white paper, so
        // the two ends are only the reference and only the work.
        ctx.globalAlpha = p.fade / 100;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        const a = (p.align.angle * Math.PI) / 180, m = [Math.cos(a) * s, Math.sin(a) * s];
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], i) => {
          const x = (sx * work.width) / 2, y = (sy * work.height) / 2;
          ctx[i ? 'lineTo' : 'moveTo'](W / 2 + p.align.x * L + x * m[0] - y * m[1], H / 2 + p.align.y * L + x * m[1] + y * m[0]);
        });
        ctx.closePath();
        ctx.clip('evenodd');
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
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

// Cropping either photo leaves the two lined up as they were. ref and work are the
// whole photos; before and after are their crops, { ref, work }.
export function recropped(align, ref, work, before, after) {
  const part = (img, c) => ({ width: img.width * c.w, height: img.height * c.h, x: img.width * (c.x + c.w / 2), y: img.height * (c.y + c.h / 2) });
  const [r1, w1, r2, w2] = [part(ref, before.ref), part(work, before.work), part(ref, after.ref), part(work, after.work)];
  const long = r => Math.max(r.width, r.height), s = fitScale(r1, w1) * align.scale, a = (align.angle * Math.PI) / 180;
  const dx = (w2.x - w1.x) * s, dy = (w2.y - w1.y) * s;
  const x = r1.x + align.x * long(r1) + dx * Math.cos(a) - dy * Math.sin(a), y = r1.y + align.y * long(r1) + dx * Math.sin(a) + dy * Math.cos(a);
  return limit({ x: (x - r2.x) / long(r2), y: (y - r2.y) / long(r2), scale: s / fitScale(r2, w2), angle: align.angle });
}
