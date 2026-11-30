'use strict';
const fs = require('node:fs');
const path = require('node:path');

function desktopVisibility(desktop, store) {
  const dir = path.resolve(desktop).toLowerCase();
  let native;
  const hide = 2, system = 4, reparse = 1024, normal = 128;
  // Explorer treats H+S as a protected hidden item, even when ordinary hidden
  // files are shown. Record only bits this app owns; never move desktop files.
  const managed = hide | system;
  const ledger = store.data.desktopHidden ||= {};
  function direct(file) {
    return typeof file === 'string' && path.isAbsolute(file) &&
      path.dirname(path.resolve(file)).toLowerCase() === dir &&
      path.basename(file).toLowerCase() !== 'desktop.ini';
  }
  function api() {
    if (!native) {
      const dll = require('koffi').load('kernel32.dll');
      native = {
        get: dll.func('uint32_t GetFileAttributesW(str16 path)'),
        set: dll.func('bool SetFileAttributesW(str16 path, uint32_t attrs)'),
        notify: require('koffi').load('shell32.dll').func('void SHChangeNotify(int32_t event, uint32_t flags, str16 file, void *unused)')
      };
    }
    return native;
  }
  function set(file, attrs) {
    if (!api().set(file, attrs)) return false;
    api().notify(0x00002000, 0x0005, file, null); // SHCNE_UPDATEITEM, SHCNF_PATHW
    return true;
  }
  function fingerprint(file) {
    try {
      const st = fs.lstatSync(file, { bigint: true });
      return (st.isFile() || st.isDirectory()) ? [st.dev, st.ino, st.birthtimeNs].join(':') : null;
    } catch { return null; }
  }
  function sync(restoreOnly = false) {
    if (store.writeBlocked) return { failed: 0 };
    const wanted = new Map();
    if (!restoreOnly && store.data.ui?.hideDesktopFiles !== false) {
      for (const f of store.folders()) for (const i of f.items) {
        const file = i.sourcePath || i.path;
        if (direct(file) && !store.data.desktopReturned?.[file.toLowerCase()]) wanted.set(file.toLowerCase(), file);
      }
    }
    let failed = 0, changed = false;
    const persist = () => { store.save(); store.flush(); return !store.dirty; };
    for (const [key, rec] of Object.entries(ledger)) {
      if (!direct(rec?.file) || fingerprint(rec.file) !== rec.fingerprint) {
        delete ledger[key]; store.save(); continue;
      }
      const attr = api().get(rec.file);
      if (attr === 0xffffffff || (attr & reparse)) { failed++; wanted.delete(key); continue; }
      const bits = rec.bits === managed ? managed : hide;
      if (!wanted.has(key)) {
        if ((attr & bits) && !set(rec.file, (attr & ~bits) || normal)) { failed++; continue; }
        changed ||= !!(attr & bits);
        delete ledger[key]; store.save();
        continue;
      }
      wanted.delete(key);
      // Do not claim an existing system bit on 0.3.0's Hidden-only entries.
      const next = bits === hide && (attr & system) ? hide : managed;
      if (next !== bits) {
        rec.bits = next;
        if (!persist()) { rec.bits = bits; failed++; continue; }
      }
      if ((attr & next) !== next) {
        if (!set(rec.file, (attr & ~normal) | next)) { failed++; continue; }
        changed = true;
      }
    }
    for (const [key, file] of wanted) {
      const tag = fingerprint(file);
      if (!tag) continue;
      const attr = api().get(file);
      // Leave pre-existing hidden and system attributes alone.
      if (attr === 0xffffffff || (attr & (managed | reparse))) continue;
      ledger[key] = { file, fingerprint: tag, bits: managed };
      if (!persist() || !set(file, (attr & ~normal) | managed)) {
        delete ledger[key]; store.save(); failed++;
      } else {
        changed = true;
      }
    }
    if (changed) {
      api().notify(0x00001000, 0x0005, desktop, null); // SHCNE_UPDATEDIR
    }
    return { failed };
  }
  return { sync };
}
module.exports = { desktopVisibility };
