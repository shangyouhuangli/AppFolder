// CDP 端到端检查（应用需带 --remote-debugging-port=9333 启动）
// 覆盖：添加条目 -> 渲染 -> 点击图标真实启动 -> 点击空白打开概览 -> 搜索过滤 -> Esc 关闭 -> 移除条目
// 说明：全部按 item.id 定位，不依赖排序/满格，避免误判
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = process.env.CDP_PORT || '9333';
const EXE = 'C:\\Windows\\System32\\notepad.exe';
const CFG = `${process.env.APPDATA}\\AppFolder\\appfolder.config.json`;

const readItems = (folderId) => {
  const cfg = JSON.parse(fs.readFileSync(CFG, 'utf8').replace(/^\uFEFF/, ''));
  const folder = cfg.folders.find((f) => f.id === folderId);
  return folder ? folder.items : [];
};

async function targets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return res.json();
}

async function waitTarget(match, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const list = await targets().catch(() => []);
    const hit = list.find((t) => t.type === 'page' && match(t));
    if (hit) return hit;
    await sleep(200);
  }
  throw new Error('等待页面超时: ' + match.toString());
}

function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  let id = 0;
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  });
  const ready = new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', () => rej(new Error('ws error')));
  });
  const send = async (method, params = {}) => {
    await ready;
    const mid = ++id;
    return new Promise((resolve, reject) => {
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
  };
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, evaluate, close: () => ws.close() };
}

async function clickAt(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1, buttons: 1 });
  await sleep(60);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, buttons: 0 });
}

const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
};

const widget = await waitTarget((t) => t.url.includes('widget/index.html'));
const w = connect(widget.webSocketDebuggerUrl);
await w.send('Runtime.enable');
const folderId = await w.evaluate(`new URLSearchParams(location.search).get('id')`);
check('找到闭合态页面', !!folderId, 'folderId=' + folderId);

// ---- 1) 添加条目（等价于拖入一个文件）
const beforeIds = new Set(readItems(folderId).map((i) => i.id));
await w.evaluate(`window.api.addPaths('${folderId}', ['${EXE.replace(/\\/g, '\\\\')}'])`);
await sleep(1800);

const after = readItems(folderId);
const added = after.find((i) => !beforeIds.has(i.id));
check('条目已写入配置', !!added, `${beforeIds.size} -> ${after.length}${added ? ' (' + added.name + ')' : ''}`);

const cell = added
  ? await w.evaluate(`
      (() => {
        const el = document.querySelector('.cell[data-id="${added.id}"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()
    `)
  : null;
check('图标已渲染', !!cell);

// ---- 2) 点击图标 -> 应真实启动
if (cell) {
  await clickAt(w, cell.x, cell.y);
  const logPath = process.env.AF_LOG;
  if (logPath) {
    let launched = false;
    for (let i = 0; i < 25 && !launched; i++) {
      await sleep(150);
      try { launched = /\[launch\] /.test(fs.readFileSync(logPath, 'utf8')); } catch {}
    }
    check('点击图标真实启动了应用', launched, launched ? '日志出现 [launch]' : '日志无记录');
  } else {
    console.log('SKIP  点击图标真实启动（未提供 AF_LOG）');
  }
}

// ---- 3) 点击玻璃空白 -> 打开概览
const blank = await w.evaluate(`
  (() => {
    const g = document.querySelector('.glass').getBoundingClientRect();
    return { x: Math.round(g.left + g.width / 2), y: Math.round(g.top + 12) };
  })()
`);
await clickAt(w, blank.x, blank.y);

let overview = null;
try {
  overview = await waitTarget((t) => t.url.includes('overview/index.html'), 8000);
  check('点击空白打开概览', true);
} catch {
  check('点击空白打开概览', false);
}

if (overview) {
  const o = connect(overview.webSocketDebuggerUrl);
  await o.send('Runtime.enable');
  await sleep(700);

  const total = await o.evaluate(`document.querySelectorAll('.app').length`);
  const labels = await o.evaluate(`[...document.querySelectorAll('.app .label')].map(e => e.textContent)`);
  check('概览渲染出应用网格', total > 0, `apps=${total}`);

  // ---- 4) 搜索（关键词取自真实条目）
  const query = String(labels[0] || '').trim().slice(0, 2);
  await o.send('Input.insertText', { text: query });
  await sleep(700);
  const filtered = await o.evaluate(`[...document.querySelectorAll('.app .label')].map(e => e.textContent)`);
  check('搜索过滤生效', query.length > 0 && filtered.length > 0 && filtered.length <= total,
    `"${query}" -> ${filtered.length}/${total}`);

  // ---- 5) Esc 关闭
  await o.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await o.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(1200);
  const stillThere = (await targets().catch(() => [])).some((t) => t.url.includes('overview/index.html'));
  check('Esc 关闭概览', !stillThere);
  o.close();
}

// ---- 6) 清理
if (added) {
  await w.evaluate(`window.api.removeItem('${folderId}', '${added.id}')`);
  await sleep(800);
  check('移除测试条目', readItems(folderId).length === beforeIds.size,
    `${after.length} -> ${readItems(folderId).length}`);
}
w.close();

const failed = results.filter((r) => !r).length;
console.log(`\n结果: ${results.length - failed}/${results.length} 通过`);
process.exit(failed ? 1 : 0);
