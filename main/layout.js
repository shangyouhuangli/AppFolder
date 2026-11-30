'use strict';

const overlaps = (a, b, gap = 0) =>
  a.x < b.x + b.width + gap && a.x + a.width + gap > b.x &&
  a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;

const contains = (outer, r) => r.x >= outer.x && r.y >= outer.y &&
  r.x + r.width <= outer.x + outer.width && r.y + r.height <= outer.y + outer.height;

function place(rect, areas, occupied, gap = 8) {
  let best = null;
  let score = Infinity;
  for (const area of areas) {
    if (rect.width > area.width || rect.height > area.height) continue;
    const right = area.x + area.width - rect.width;
    const bottom = area.y + area.height - rect.height;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
    const xs = [rect.x, area.x, right];
    const ys = [rect.y, area.y, bottom];
    for (const b of occupied) {
      xs.push(b.x - rect.width - gap, b.x + b.width + gap);
      ys.push(b.y - rect.height - gap, b.y + b.height + gap);
    }
    for (const rawX of xs) for (const rawY of ys) {
      const x = clamp(rawX, area.x, right);
      const y = clamp(rawY, area.y, bottom);
      const candidate = { ...rect, x, y };
      const distance = (rect.x - x) ** 2 + (rect.y - y) ** 2;
      if (distance < score && !occupied.some(b => overlaps(candidate, b, gap))) {
        best = candidate;
        score = distance;
      }
    }
  }
  return best;
}

function snapToEdges(rect, areas, occupied, gap = 8, threshold = 12) {
  const dx = [], dy = [];
  for (const a of areas) {
    dx.push(a.x - rect.x, a.x + a.width - rect.x - rect.width);
    dy.push(a.y - rect.y, a.y + a.height - rect.y - rect.height);
  }
  for (const b of occupied) {
    dx.push(b.x - rect.x, b.x + b.width - rect.x - rect.width,
      b.x - rect.x - rect.width - gap, b.x + b.width + gap - rect.x);
    dy.push(b.y - rect.y, b.y + b.height - rect.y - rect.height,
      b.y - rect.y - rect.height - gap, b.y + b.height + gap - rect.y);
  }
  const near = ds => ds.filter(n => Math.abs(n) <= threshold).sort((a, b) => Math.abs(a) - Math.abs(b))[0] || 0;
  return { ...rect, x: rect.x + near(dx), y: rect.y + near(dy) };
}
module.exports = { overlaps, contains, place, snapToEdges };
