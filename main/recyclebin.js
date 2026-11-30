'use strict';
/**
 * 从回收站恢复被删掉的快捷方式（只复制，不改回收站、不改桌面）。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const { scriptPath } = require('./paths');
const SCRIPT = scriptPath('restore-from-recyclebin.ps1');

/**
 * @param {Array<{id:string,name:string}>} items 需要找回的条目
 * @param {string} shortcutsDir 复制到哪个目录
 * @returns {Promise<Map<string,{ok:boolean,path:string,original:string}>>} key 为 item.id
 */
function restoreFromRecycleBin(items, shortcutsDir) {
  const list = (items || []).filter((i) => i && i.id && i.name);
  if (list.length === 0) return Promise.resolve(new Map());

  const tag = crypto.randomBytes(6).toString('hex');
  const inFile = path.join(os.tmpdir(), `af-rb-${tag}.json`);
  const outFile = path.join(os.tmpdir(), `af-rb-${tag}.out.json`);

  return new Promise((resolve) => {
    const done = (map) => {
      try { fs.unlinkSync(inFile); } catch {}
      try { fs.unlinkSync(outFile); } catch {}
      resolve(map || new Map());
    };

    try {
      fs.writeFileSync(inFile, JSON.stringify(list.map((i) => ({ id: i.id, name: i.name }))), 'utf8');
    } catch {
      return done(new Map());
    }

    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SCRIPT,
        '-InputPath',
        inFile,
        '-ShortcutsDir',
        shortcutsDir,
        '-OutputPath',
        outFile
      ],
      { windowsHide: true, timeout: 30000 },
      (err) => {
        if (err) {
          console.error('[recyclebin] 恢复失败:', err.message);
          return done(new Map());
        }
        const map = new Map();
        try {
          const raw = fs.readFileSync(outFile, 'utf8').replace(/^\uFEFF/, '');
          for (const rec of JSON.parse(raw)) {
            if (rec && rec.id) map.set(rec.id, rec);
          }
        } catch (e) {
          console.error('[recyclebin] 结果解析失败:', e.message);
        }
        done(map);
      }
    );
  });
}

module.exports = { restoreFromRecycleBin };
