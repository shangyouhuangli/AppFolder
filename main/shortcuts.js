'use strict';
/**
 * 快捷方式相关的工具：
 *  - resolveShortcuts：批量解析 .lnk/.url 的真实目标（一次 PowerShell 调用）
 *  - buildShortcutIndex / findShortcutByName：在桌面 / 开始菜单里按名字找同名快捷方式（用于自愈）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const { scriptPath } = require('./paths');
const SCRIPT = scriptPath('resolve-shortcuts.ps1');
const SHORTCUT_RE = /\.(lnk|url)$/i;

/**
 * @param {string[]} paths
 * @returns {Promise<Map<string, {src:string,target:string,args:string,workdir:string}>>}
 */
function resolveShortcuts(paths) {
  const list = [...new Set((paths || []).filter(Boolean))];
  if (list.length === 0) return Promise.resolve(new Map());

  const tag = crypto.randomBytes(6).toString('hex');
  const inFile = path.join(os.tmpdir(), `af-resolve-${tag}.json`);
  const outFile = path.join(os.tmpdir(), `af-resolve-${tag}.out.json`);

  return new Promise((resolve) => {
    const done = (map) => {
      try { fs.unlinkSync(inFile); } catch {}
      try { fs.unlinkSync(outFile); } catch {}
      resolve(map || new Map());
    };

    try {
      fs.writeFileSync(inFile, JSON.stringify(list.map((src) => ({ src }))), 'utf8');
    } catch {
      return done(new Map());
    }

    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-InputPath', inFile, '-OutputPath', outFile],
      { windowsHide: true, timeout: 20000 },
      (err) => {
        if (err) {
          console.error('[shortcuts] 解析失败:', err.message);
          return done(new Map());
        }
        const map = new Map();
        try {
          const raw = fs.readFileSync(outFile, 'utf8').replace(/^\uFEFF/, '');
          for (const rec of JSON.parse(raw)) {
            if (rec && rec.src) map.set(rec.src, rec);
          }
        } catch (e) {
          console.error('[shortcuts] 结果解析失败:', e.message);
        }
        done(map);
      }
    );
  });
}

function shortcutDirs(app) {
  const dirs = [];
  try { dirs.push(app.getPath('desktop')); } catch {}
  dirs.push('C:\\Users\\Public\\Desktop');
  if (process.env.APPDATA) {
    dirs.push(path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  }
  if (process.env.ProgramData) {
    dirs.push(path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  }
  return dirs.filter((d) => {
    try { return fs.statSync(d).isDirectory(); } catch { return false; }
  });
}

/** 归一化名字：去掉扩展名、Windows 追加的 " - 快捷方式"、结尾的 " - "，压空格转小写 */
function normalizeName(name) {
  return String(name || '')
    .replace(SHORTCUT_RE, '')
    .replace(/\.(exe|lnk)$/i, '')
    .replace(/\s*-\s*快捷方式$/i, '')
    .replace(/\s*-\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** 一次性把桌面 / 开始菜单里的快捷方式建成索引 */
function buildShortcutIndex(app) {
  const list = [];
  const walk = (dir, depth) => {
    if (depth > 5) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, depth + 1);
      } else if (SHORTCUT_RE.test(e.name)) {
        const base = path.basename(e.name, path.extname(e.name));
        list.push({ base, norm: normalizeName(base), full });
      }
    }
  };
  for (const dir of shortcutDirs(app)) walk(dir, 0);
  return list;
}

/**
 * 按显示名找同名快捷方式：先精确匹配，再归一化匹配，最后归一化前缀匹配。
 * @param {string} name
 * @param {import('electron').App} app
 * @param {Array<{base:string,norm:string,full:string}>} [index]
 */
function findShortcutByName(name, app, index) {
  const want = String(name || '').trim().toLowerCase();
  if (!want) return null;

  const list = index || buildShortcutIndex(app);
  const wantNorm = normalizeName(name);
  const shortest = (arr) => (arr.length ? arr.slice().sort((a, b) => a.length - b.length)[0] : null);

  const exact = list.filter((e) => e.base.toLowerCase() === want).map((e) => e.full);
  if (exact.length) return shortest(exact);

  if (wantNorm.length >= 3) {
    const normed = list.filter((e) => e.norm === wantNorm).map((e) => e.full);
    if (normed.length) return shortest(normed);

    const prefixed = list.filter((e) => e.norm.startsWith(wantNorm)).map((e) => e.full);
    if (prefixed.length) return shortest(prefixed);
  }
  return null;
}

module.exports = { resolveShortcuts, findShortcutByName, buildShortcutIndex, normalizeName };
