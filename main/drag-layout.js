'use strict';
const { overlaps } = require('./layout');

// Slide one axis at a time; clamp against the swept edge, not the shadow.
function slide(from, want, occupied) {
  let x = want.x, y = want.y;
  const hits = new Set();
  for (const [id, b] of occupied) {
    if (from.y >= b.y + b.height || from.y + from.height <= b.y) continue;
    if (x > from.x && from.x + from.width <= b.x && x + from.width > b.x) {
      x = b.x - from.width; hits.add(id);
    } else if (x < from.x && from.x >= b.x + b.width && x < b.x + b.width) {
      x = b.x + b.width; hits.add(id);
    }
  }
  for (const [id, b] of occupied) {
    if (x >= b.x + b.width || x + from.width <= b.x) continue;
    if (y > from.y && from.y + from.height <= b.y && y + from.height > b.y) {
      y = b.y - from.height; hits.add(id);
    } else if (y < from.y && from.y >= b.y + b.height && y < b.y + b.height) {
      y = b.y + b.height; hits.add(id);
    }
  }
  const rect = { ...from, x, y };
  return { rect: occupied.some(([, b]) => overlaps(rect, b)) ? from : rect, hits };
}

function alignment(rect, areas, occupied, limit = 12) {
  const size = { x: 'width', y: 'height' };
  const cross = { x: 'y', y: 'x' };
  const guides = {};
  for (const axis of ['x','y']) {
    const length = size[axis], perpendicular = cross[axis], breadth = size[perpendicular];
    const edges = [...areas.map(r => [r, true]), ...occupied.map(r => [r, false])];
    for (const [b, screen] of edges) {
      if (rect[perpendicular] > b[perpendicular] + b[breadth] + 24 ||
          rect[perpendicular] + rect[breadth] < b[perpendicular] - 24) continue;
      for (const source of [0, 1]) for (const target of [0, 1]) {
        if (screen && source !== target) continue;
        const at = b[axis] + target * b[length];
        const delta = at - rect[axis] - source * rect[length];
        if (Math.abs(delta) <= limit && (!guides[axis] || Math.abs(delta) < Math.abs(guides[axis].delta))) {
          guides[axis] = { at, delta };
        }
      }
    }
  }
  return guides;
}
module.exports = { slide, alignment };
