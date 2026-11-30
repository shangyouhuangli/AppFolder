'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../main/store');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appfolder-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'config.json');
}

test('writes config and preserves previous valid version', t => {
  const file = fixture(t);
  const store = new Store(file);
  const folder = store.createFolder({ name: 'before' });
  store.flush();
  store.update(folder.id, { name: 'after' });
  store.flush();
  assert.equal(new Store(file).folders()[0].name, 'after');
  assert.equal(JSON.parse(fs.readFileSync(file + '.bak')).folders[0].name, 'before');
  assert.equal(fs.readdirSync(path.dirname(file)).length, 2);
});

test('recovers from invalid JSON without overwriting the backup', t => {
  const file = fixture(t);
  fs.writeFileSync(file, '{');
  const valid = '{"folders":[{"id":"f_one","name":"backup","items":[]}]}';
  fs.writeFileSync(file + '.bak', valid);
  const store = new Store(file);
  assert.equal(store.recovering, true);
  store.flush();
  assert.equal(JSON.parse(fs.readFileSync(file)).folders[0].id, 'f_one');
  assert.equal(fs.readFileSync(file + '.bak', 'utf8'), valid);
});

test('does not overwrite a corrupt config with no recoverable backup', t => {
  const file = fixture(t);
  fs.writeFileSync(file, '{');
  const store = new Store(file);
  store.createFolder({ name: 'in memory only' });
  store.flush();
  assert.equal(store.writeBlocked, true);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
});
