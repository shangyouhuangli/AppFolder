'use strict';
/**
 * 把拖进来的路径转换成配置里的 item 结构。
 * 只保留用户亲手拖入的东西 —— 不做任何全盘扫描 / 自动收录。
 *
 * 关键点：.lnk / .url 会被**复制**到应用自己的 shortcuts 目录再引用，
 * 这样即使你把桌面上的那个快捷方式删了，文件夹里的条目照样能用。
 * 同时记录快捷方式指向的真实 target / args，作为再下一层兜底。
 */
const fs = require('fs');
const path = require('path');
const { uid } = require('./store');

const APP_EXTS = new Set(['.exe', '.lnk', '.url', '.bat', '.cmd', '.msc', '.appref-ms', '.ps1']);
const SHORTCUT_EXT = /\.(lnk|url|appref-ms)$/i;

function describe(p) {
  let stat = null;
  try {
    stat = fs.statSync(p);
  } catch {
    stat = null;
  }
  const ext = path.extname(p).toLowerCase();
  const isDir = !!stat && stat.isDirectory();

  let kind = 'file';
  if (isDir) kind = 'folder';
  else if (APP_EXTS.has(ext)) kind = 'app';
  else if (/^https?:/i.test(p)) kind = 'url';

  const base = ext ? path.basename(p, ext) : path.basename(p);
  return { kind, ext, isDir, name: base || path.basename(p) };
}

/**
 * @param {{icons: import('./icons').IconCache, shortcutsDir: string,
 *          resolveShortcuts: (paths: string[]) => Promise<Map<string, any>>}} deps
 */
function makeItemFactory(deps) {
  const { icons, shortcutsDir, resolveShortcuts } = deps;

  /**
   * @param {string[]} paths 绝对路径（顺序即显示顺序）
   * @param {Array<{path:string, sourcePath?:string}>} existing 同一文件夹已有条目，用于去重
   */
  return async function buildItems(paths, existing = []) {
    const seen = new Set(
      existing.map((i) => String(i.sourcePath || i.path).toLowerCase())
    );

    const cleaned = [];
    for (const raw of paths) {
      const p = String(raw || '').trim();
      if (!p) continue;
      const key = p.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(p);
    }

    // 先把这一批里的快捷方式一次性解析出来
    const shortcutPaths = cleaned.filter((p) => SHORTCUT_EXT.test(p) && fs.existsSync(p));
    const resolved = shortcutPaths.length ? await resolveShortcuts(shortcutPaths) : new Map();

    const out = [];
    for (const p of cleaned) {
      const info = describe(p);
      const id = uid('i_');

      let storedPath = p;
      let sourcePath = null;
      let target = null;
      let args = '';

      if (shortcutPaths.includes(p)) {
        // 复制一份到自己的目录，和原始位置彻底解耦
        const ext = path.extname(p).toLowerCase();
        const copy = path.join(shortcutsDir, id + ext);
        try {
          fs.mkdirSync(shortcutsDir, { recursive: true });
          fs.copyFileSync(p, copy);
          storedPath = copy;
          sourcePath = p;
        } catch (err) {
          console.error('[items] 复制快捷方式失败:', err.message);
        }
        const r = resolved.get(p);
        if (r) {
          target = r.target || null;
          args = r.args || '';
        }
      }

      let iconFile = null;
      try {
        iconFile = await icons.ensure(fs.existsSync(p) ? p : storedPath);
      } catch {
        iconFile = null;
      }

      out.push({
        id,
        name: info.name,
        path: storedPath,
        sourcePath,
        target,
        args,
        kind: info.kind,
        iconFile,
        launchCount: 0,
        lastUsedAt: 0,
        addedAt: Date.now()
      });
    }
    return out;
  };
}

module.exports = { makeItemFactory, describe };
