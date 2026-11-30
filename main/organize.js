'use strict';
const identity = i => String(i.sourcePath || i.path).toLowerCase();

function transfer(source, target, ids, { copy = false, anchor = null, after = false } = {}, makeId) {
  const selected = new Set(ids);
  const moving = source.filter(i => selected.has(i.id));
  if (!moving.length || (source === target && (copy || selected.has(anchor)))) return null;
  let list = source === target ? target.filter(i => !selected.has(i.id)) : [...target];
  const existing = new Set(list.map(identity));
  const accepted = source === target ? moving : moving.filter(i => {
    const key = identity(i);
    if (existing.has(key)) return false;
    existing.add(key);
    return true;
  });
  if (!accepted.length) return null;
  const index = anchor ? list.findIndex(i => i.id === anchor) : -1;
  list.splice(index === -1 ? list.length : index + Number(after), 0,
    ...accepted.map(i => copy ? { ...i, id: makeId() } : i));
  const removed = new Set(accepted.map(i => i.id));
  return { target: list, source: source === target ? list : copy ? source : source.filter(i => !removed.has(i.id)) };
}

module.exports = { transfer, identity };
