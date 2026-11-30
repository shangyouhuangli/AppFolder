'use strict';
/**
 * 极简 JSON 配置存储。
 * 所有文件夹、条目、窗口位置都保存在 userData/appfolder.config.json。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const uid = (prefix = '') => prefix + crypto.randomBytes(4).toString('hex');

const DEFAULTS = () => ({ version: 1, folders: [] });

class Store {
  constructor(file) {
    this.file = file;
    this.data = DEFAULTS();
    this._timer = null;
    this.load();
  }

  load() {
    this.writeBlocked = false;
    this.recovering = false;
    const backup = this.file + '.bak';
    const read = file => {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (!Array.isArray(parsed?.folders) || parsed.folders.some(f => !f || typeof f.id !== 'string')) {
        throw new Error('invalid folders');
      }
      return parsed;
    };
    try {
      this.data = read(this.file);
    } catch (err) {
      try {
        this.data = read(backup);
        this.recovering = true;
        console.warn('[store] 已从备份恢复:', this.file);
      } catch (fallback) {
        this.writeBlocked = err.code !== 'ENOENT' || fallback.code !== 'ENOENT';
        if (this.writeBlocked) console.error('[store] 配置不可读，已禁止覆盖:', err.message);
      }
    }
    for (const f of this.data.folders) {
      if (!Array.isArray(f.items)) f.items = [];
      if (!f.sort) f.sort = 'recent';
    }
  }

  save() {
    this.dirty = true;
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 150);
  }

  flush() {
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
    if (!this.dirty && !this.recovering) return;
    if (this.writeBlocked) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      if (!this.recovering && fs.existsSync(this.file)) {
        this.atomicWrite(this.file + '.bak', fs.readFileSync(this.file));
      }
      this.atomicWrite(this.file, JSON.stringify(this.data, null, 2));
      this.dirty = false;
      this.recovering = false;
    } catch (err) {
      console.error('[store] 保存失败:', err.message);
    }
  }

  atomicWrite(file, contents) {
    const tmp = file + '.' + uid('tmp-');
    try {
      const fd = fs.openSync(tmp, 'wx');
      try {
        fs.writeFileSync(fd, contents);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, file);
    } finally {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }

  folders() {
    return this.data.folders;
  }

  get(id) {
    return this.data.folders.find((f) => f.id === id) || null;
  }

  createFolder(partial = {}) {
    const folder = {
      id: uid('f_'),
      name: partial.name || '新文件夹',
      items: [],
      sort: 'recent',
      accent: partial.accent || null,
      bounds: partial.bounds || null
    };
    this.data.folders.push(folder);
    this.save();
    return folder;
  }

  update(id, patch) {
    const f = this.get(id);
    if (!f) return null;
    Object.assign(f, patch);
    this.save();
    return f;
  }

  removeFolder(id) {
    this.data.folders = this.data.folders.filter((f) => f.id !== id);
    this.save();
  }

  addItems(id, items) {
    const f = this.get(id);
    if (!f) return null;
    f.items.push(...items);
    this.save();
    return f;
  }

  removeItem(id, itemId) {
    const f = this.get(id);
    if (!f) return null;
    f.items = f.items.filter((i) => i.id !== itemId);
    this.save();
    return f;
  }

  touch(id, itemId) {
    const f = this.get(id);
    if (!f) return null;
    const item = f.items.find((i) => i.id === itemId);
    if (item) {
      item.launchCount = (item.launchCount || 0) + 1;
      item.lastUsedAt = Date.now();
      this.save();
    }
    return item;
  }
}

module.exports = { Store, uid };
