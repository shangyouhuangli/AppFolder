'use strict';
/**
 * 路径工具。
 * 打包后应用代码在 app.asar 里，而 asar 是单个文件：
 *   - 子进程（powershell.exe -File xxx.ps1）无法读取 asar 内部的路径
 *   - 所以 scripts/ 目录必须通过 asarUnpack 解包到 app.asar.unpacked/
 * 这里统一把 asar 路径映射到 asar.unpacked，开发态（无 asar）原样返回。
 */
const path = require('path');

const ROOT = path.join(__dirname, '..');

function unpackPath(p) {
  if (!p) return p;
  return String(p).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

/** 取 scripts/ 下某个脚本的真实可执行路径 */
function scriptPath(name) {
  return unpackPath(path.join(ROOT, 'scripts', name));
}

module.exports = { ROOT, unpackPath, scriptPath };
