// 验证"拖入的快捷方式被复制到应用目录，原文件删掉后仍可启动"
// 前置：应用带 --remote-debugging-port=9333 启动；临时 .lnk 由外层脚本创建，路径通过 env 传入
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = process.env.CDP_PORT || '9333';
const TMP_LNK = process.env.AF_TEST_LNK;
const LOG = process.env.AF_LOG;

const cfgPath = path.join(process.env.APPDATA, 'AppFolder', 'appfolder.config.json');
const readCfg = () => JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));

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
  throw new Error('等待页面超时');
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

const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
};

if (!TMP_LNK || !fs.existsSync(TMP_LNK)) {
  console.error('缺少 AF_TEST_LNK 或临时快捷方式不存在');
  process.exit(1);
}

const widget = await waitTarget((t) => t.url.includes('widget/index.html'));
const w = connect(widget.webSocketDebuggerUrl);
await w.send('Runtime.enable');
const folderId = await w.evaluate(`new URLSearchParams(location.search).get('id')`);

const beforeIds = new Set(
  readCfg().folders.flatMap((f) => f.items.map((i) => i.id))
);

// 1) 把它加进文件夹（等价于拖进去）
await w.evaluate(`window.api.addPaths('${folderId}', ['${TMP_LNK.replace(/\\/g, '\\\\')}'])`);
await sleep(1800);

const cfg1 = readCfg();
const added = cfg1.folders.flatMap((f) => f.items).find((i) => !beforeIds.has(i.id));
check('条目已添加', !!added, added ? added.name : '');

const shortcutsDir = path.join(process.env.APPDATA, 'AppFolder', 'shortcuts');
const copied = added && added.path && added.path.startsWith(shortcutsDir);
check('快捷方式已复制到应用目录', !!copied, added ? added.path : '');
check('复制出的文件确实存在', !!(added && fs.existsSync(added.path)));
check('记录了原始来源', !!(added && added.sourcePath === TMP_LNK));
check('解析出真实目标 exe', !!(added && added.target && fs.existsSync(added.target)), added?.target || '');

// 2) 删掉"桌面上的"原始快捷方式
fs.unlinkSync(TMP_LNK);
await sleep(300);
check('原始快捷方式已删除', !fs.existsSync(TMP_LNK));

// 3) 点击这个图标 —— 应该仍然能启动
const cells = await w.evaluate(`
  (() => {
    const el = [...document.querySelectorAll('.cell')].find((c) => c.dataset.id === '${added.id}');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()
`);
check('图标已渲染', !!cells);

if (cells) {
  await w.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cells.x, y: cells.y, button: 'none', buttons: 0 });
  await w.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cells.x, y: cells.y, button: 'left', clickCount: 1, buttons: 1 });
  await sleep(60);
  await w.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cells.x, y: cells.y, button: 'left', clickCount: 1, buttons: 0 });
  await sleep(2000);
}

await sleep(1200);
const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : '';
const launched = /\[launch\]/.test(log) && !/\[launch\] 失败/.test(log.split('[launch]').pop() || '');
check('删除原文件后仍能启动', launched, launched ? '日志里出现 [launch]' : '日志未见成功记录');

// 4) 清理
await w.evaluate(`window.api.removeItem('${folderId}', '${added.id}')`);
await sleep(600);
const stillThere = readCfg().folders.flatMap((f) => f.items).some((i) => i.id === added.id);
check('测试条目已清理', !stillThere);

w.close();
const failed = results.filter((r) => !r).length;
console.log(`\n结果: ${results.length - failed}/${results.length} 通过`);
process.exit(failed ? 1 : 0);
