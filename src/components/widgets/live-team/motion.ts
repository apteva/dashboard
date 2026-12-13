const clamp = (x: number) => Math.max(0, Math.min(1, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const unit = (a: number, b: number, t: number) => clamp((t - a) / (b - a));
const ease = (a: number, b: number, t: number) => {
  const u = unit(a, b, t);
  return u * u * (3 - 2 * u);
};
function position(field: HTMLElement, el: HTMLElement) {
  const box = field.getBoundingClientRect(),
    r = el.getBoundingClientRect();
  return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2, w: r.width, h: r.height };
}
const noise = (n: number) => {
  const x = Math.sin(23.731 * n + 1.9) * 9745.325;
  return x - Math.floor(x);
};
const grains = Array.from({ length: 370 }, (_, i) => ({
  start: noise(i * 8) * 0.255,
  span: 0.38 + noise(i * 8 + 1) * 0.15,
  u: noise(i * 8 + 2) - 0.5,
  v: noise(i * 8 + 3) - 0.5,
  lift: noise(i * 8 + 4) - 0.5,
  depth: noise(i * 8 + 5),
  phase: noise(i * 8 + 6) * Math.PI * 2,
  size: 0.65 + noise(i * 8 + 7) * 1.13,
}));
export function appear(
  field: HTMLElement,
  layer: HTMLCanvasElement,
  from: HTMLElement | undefined,
  dest: HTMLElement,
  t: number,
  quiet: boolean,
) {
  const s = dest.style;
  const p = quiet ? 0.32 + t * 0.68 : t;
  const fade = (key: string, start: number, end: number) => s.setProperty(key, String(ease(start, end, p)));
  fade("--presence", 0.24, 0.76);
  s.setProperty("--softness", (quiet ? 0 : 3.3 * (1 - ease(0.34, 0.7, p))) + "px");
  fade("--symbol", 0.33, 0.64);
  fade("--name", 0.4, 0.69);
  fade("--role", 0.48, 0.78);
  fade("--details", 0.57, 0.91);
  if (!from || quiet) return;
  const ctx = layer.getContext("2d");
  if (!ctx) return;
  const w = field.clientWidth,
    h = field.clientHeight,
    scale = Math.min(devicePixelRatio || 1, 2, 4096 / h, 4096 / w);
  if (layer.width !== Math.round(w * scale) || layer.height !== Math.round(h * scale)) {
    layer.width = Math.round(w * scale);
    layer.height = Math.round(h * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (quiet || t > 0.9) return;
  const a = position(field, from),
    b = position(field, dest);
  const same = Math.abs(a.y - b.y) < a.h * 0.7;
  const sign = b.x >= a.x ? 1 : -1;
  const x0 = a.x + sign * a.w * 0.31,
    y0 = a.y - (same ? 0.38 : 0.14) * a.h;
  const dx = b.x - x0,
    dy = b.y - y0,
    len = Math.hypot(dx, dy) || 1;
  const bend = same ? Math.min(50, a.h * 0.37 + 14) : Math.min(55, len * 0.17);
  ctx.fillStyle = getComputedStyle(field).color;
  for (const g of grains) {
    const k = unit(0.035 + g.start, 0.035 + g.start + g.span, t);
    if (k <= 0 || k >= 1) continue;
    const f = k * k * (3 - 2 * k),
      drift = Math.sin(Math.PI * f);
    const spread = ease(0.53, 0.98, f);
    const trail = drift * (g.lift * 21 + Math.sin(g.phase + f * 6) * 4);
    const x =
      x0 +
      dx * f +
      g.u * (spread * (b.w - 10) + (1 - f) * a.w * 0.32) +
      (same ? 0 : (((bend + trail) * dy) / len) * drift);
    const y =
      y0 +
      dy * f +
      g.v * (spread * (b.h - 9) + (1 - f) * a.h * 0.22) +
      (same ? -bend * drift + trail : ((-(bend + trail) * dx) / len) * drift);
    ctx.globalAlpha = (0.16 + 0.63 * g.depth) * ease(0, 0.18, k) * (1 - ease(0.67, 1, k)) * (1 - ease(0.58, 0.85, t));
    ctx.fillRect(x, y, g.size, g.size);
  }
  ctx.globalAlpha = 1;
}
export function fly(
  field: HTMLElement,
  from: HTMLElement,
  to: HTMLElement,
  packet: HTMLElement,
  t: number,
  sub = false,
) {
  const tail = packet.parentElement!.querySelectorAll<HTMLElement>(".tail");
  const a = position(field, from),
    b = position(field, to),
    dx = b.x - a.x,
    dy = b.y - a.y,
    len = Math.hypot(dx, dy) || 1;
  const f = ease(sub ? 0.19 : 0.05, 0.84, t);
  const arc = Math.min(len * 0.3, Math.abs(dx) > Math.abs(dy) ? 48 : 62) * (sub ? -1 : 1);
  const point = (s: number) => {
    const bend = Math.sin(Math.PI * s) * arc;
    const x = lerp(a.x, b.x, s) + (dy / len) * bend,
      y = lerp(a.y, b.y, s) - (dx / len) * bend;
    return [
      Math.max(8 + packet.offsetWidth / 2, Math.min(field.clientWidth - packet.offsetWidth / 2 - 8, x)),
      Math.max(24, Math.min(field.clientHeight - 24, y)),
    ];
  };
  const [x, y] = point(f),
    alpha = Math.min(1, f * 7, (1 - f) * 7),
    scale = 0.54 + 0.5 * Math.sin(Math.PI * f) ** 0.42;
  packet.style.opacity = String(alpha);
  packet.style.transform =
    "translate(" +
    x +
    "px," +
    y +
    "px) translate(-50%,-50%) scale(" +
    scale +
    ") rotate(" +
    -6 * Math.cos(Math.PI * f) +
    "deg)";
  tail.forEach((d, j) => {
    const [px, py] = point(Math.max(0, f - 0.032 * (j + 1)));
    d.style.opacity = String((1 - j / 7) * alpha * 0.8);
    d.style.transform = "translate(" + px + "px," + py + "px) scale(" + (1 - 0.1 * j) + ")";
  });
}
