'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function putOnDesktop(item, desktop, writeShortcut) {
  const original = item.sourcePath || item.path;
  if (typeof original === 'string' && path.isAbsolute(original) &&
      path.dirname(path.resolve(original)).toLowerCase() === path.resolve(desktop).toLowerCase() &&
      fs.existsSync(original)) return original;
  const target = item.path;
  if (typeof target !== 'string' || !path.isAbsolute(target) || !fs.existsSync(target)) return null;
  const ext = /\.(lnk|url|appref-ms)$/i.exec(target)?.[0] || '.lnk';
  let name = String(item.name || path.basename(target)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100).replace(/[ .]+$/, '') || 'AppFolder';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = '_' + name;
  let from = target;
  let tempDir;
  try {
    if (!/\.(lnk|url|appref-ms)$/i.test(target)) {
      tempDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'AppFolder-drop-'));
      from = path.join(tempDir, randomUUID() + '.lnk');
      if (!writeShortcut(from, { target })) return null;
    }
    for (let n = 1; n <= 100; ++n) {
      const to = path.join(desktop, name + (n === 1 ? '' : ' (' + n + ')') + ext);
      try { fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL); return to; }
      catch (err) { if (err.code !== 'EEXIST') throw err; }
    }
    return null;
  } finally {
    if (tempDir) {
      try { fs.unlinkSync(from); } catch {}
      try { fs.rmdirSync(tempDir); } catch {}
    }
  }
}
module.exports = { putOnDesktop };
