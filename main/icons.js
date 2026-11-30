'use strict';
/**
 * 图标缓存：调用 scripts/extract-icons.ps1 用 IShellItemImageFactory 提取 256px PNG。
 * 同一批请求会合并成一次 PowerShell 调用（避免每个图标都启动一次进程）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

class IconCache {
  constructor({ dir, script, size = 256 }) {
    this.dir = dir;
    this.script = script;
    this.size = size;
    this.queue = new Map();
    this.timer = null;
    this.running = false;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  keyFor(src) {
    let sig = '';
    try {
      const st = fs.statSync(src);
      sig = `${st.mtimeMs}:${st.size}`;
    } catch {
      sig = 'nostat';
    }
    return crypto
      .createHash('sha1')
      .update(String(src).toLowerCase() + '|' + sig)
      .digest('hex')
      .slice(0, 24);
  }

  /**
   * @returns {Promise<string|null>} 图标文件名（位于缓存目录），失败返回 null
   */
  ensure(src) {
    const file = this.keyFor(src) + '.png';
    const out = path.join(this.dir, file);
    if (fs.existsSync(out)) return Promise.resolve(file);

    return new Promise((resolve) => {
      this.queue.set(out, { src, out, resolve });
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = null;
        this._flush();
      }, 60);
    });
  }

  async _flush() {
    if (this.running || this.queue.size === 0) return;
    this.running = true;
    const batch = [...this.queue.values()];
    this.queue.clear();

    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const inFile = path.join(this.dir, `.in-${stamp}.json`);
    const outFile = path.join(this.dir, `.out-${stamp}.json`);

    try {
      fs.writeFileSync(inFile, JSON.stringify(batch.map((b) => ({ src: b.src, out: b.out }))), 'utf8');
      await new Promise((resolve, reject) => {
        execFile(
          'powershell.exe',
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            this.script,
            '-InputPath',
            inFile,
            '-OutputPath',
            outFile,
            '-Size',
            String(this.size)
          ],
          { windowsHide: true, timeout: 45000 },
          (err) => (err ? reject(err) : resolve())
        );
      });
    } catch (err) {
      console.error('[icons] 提取失败:', err.message);
    } finally {
      try { fs.unlinkSync(inFile); } catch {}
      try { fs.unlinkSync(outFile); } catch {}
    }

    for (const b of batch) {
      b.resolve(fs.existsSync(b.out) ? path.basename(b.out) : null);
    }

    this.running = false;
    if (this.queue.size) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this._flush();
      }, 30);
    }
  }
}

module.exports = { IconCache };
