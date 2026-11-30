# AppFolder

**把 Windows 桌面上的常用应用收进几个玻璃面板。** 常用项直接点击启动，其余项通过带搜索的应用概览打开。

<p>
  <img src="docs/screenshots/f_demo.png" alt="常用应用面板：玻璃背景、应用图标和溢出计数" width="225">
  <img src="docs/screenshots/f_tools.png" alt="较宽的系统工具面板" width="295">
</p>

上图为 AppFolder 实际运行截图。演示使用独立配置、Windows 自带应用和示例背景，不包含桌面文件名、个人快捷方式或账号信息。

## 功能

- **桌面面板**：多个文件夹独立布局，可拖动、缩放和重命名；面板按尺寸显示部分图标。
- **应用概览**：点面板空白处或溢出图标打开概览，输入关键词过滤，按 Esc 关闭。
- **拖放收纳**：支持 Windows 快捷方式、程序和常见文件。快捷方式会复制到本地配置目录；程序和普通文件仍引用原路径。
- **登录启动**：可从托盘启用，启动时不抢焦点，不额外创建文件夹。
- **本地配置**：布局和条目保存在本机，配置写入保留上一份有效备份。

## 上手

需要 **Windows x64** 和 [Node.js](https://nodejs.org/)（建议 22 或更新版本）。在项目目录运行：

```powershell
npm ci
npm start
```

1. 从桌面或开始菜单把快捷方式拖进面板。
2. 点击图标启动应用；点击面板空白处打开概览。
3. 通过托盘菜单新建文件夹、显示或隐藏面板、打开配置目录。
4. 退出请使用托盘的「退出 AppFolder」；开发模式不注册 Windows 登录项。

## 整理图标

- 在任一面板按住左键约 1 秒，或选择「编辑布局」；所有面板一起进入编辑，继续按住即可拖动当前面板，点桌面或按 Esc 退出，在面板或概览拖动图标调整**自定义顺序**。拖到另一面板可移动，按住 Ctrl 则复制。也能右键选择「移动到…」或「复制到…」。
- 概览支持从空白区域按住左键框选，也支持 Ctrl 多选和 Shift 连选。点击「批量操作」整理；Delete 只移出收纳夹，Ctrl+Z 撤销最近的整理。明确选择「删除磁盘文件」才会弹窗确认并尝试送入 Windows 回收站；它不会删除快捷方式指向的目标。
- 右键图标可设为「面板常驻」。右键面板可切换紧凑、标准、大图标样式，以及标题、强调色和透明度。
- 编辑模式中可以拖动和缩放面板。玻璃边缘不会重叠（阴影不计），对齐线在拖动时预览，松开才吸附；屏幕变化后会重新分配位置，实在放不下时会暂时收起部分面板，空间恢复后可再显示。
- 托盘的「隐藏已收纳的桌面文件图标」默认开启，只修改当前用户桌面直接收纳文件和目录的隐藏属性。关闭或移出收纳夹后会恢复本应用隐藏的文件；不会隐藏系统项、重解析点或公共桌面文件。不修改 Windows 的显示设置；用可逆的“隐藏 + 系统”标记让受管理条目不再以半透明图标显示。若 Windows 另行开启了显示受保护的系统文件，此方式仍会受该设置影响。

## 运行截图

**应用概览**

![AppFolder 应用概览，显示演示配置中的 Windows 自带应用](docs/screenshots/overview.png)

**搜索过滤**

![输入“系统”后，概览只保留匹配的系统信息条目](docs/screenshots/search.png)

## 自启和配置

- 正式应用通过托盘的「登录时启动」设置 Windows 当前用户登录项；已注册且指向当前副本的旧计划任务也能继续使用。不要同时手动配置两套入口。
- 登录前没有用户桌面。AppFolder 在用户会话中显示；Windows 冷启动和其他登录项会影响实际首帧时间。
- 配置：`%APPDATA%\AppFolder\appfolder.config.json`；备份：同目录 `appfolder.config.json.bak`。
- 排查启动时可看 `%APPDATA%\AppFolder\logs\app.log` 中的 `autostart=true`、窗口显示和钉桌面记录。公开提交日志前请删除个人路径和信息。

## 开发与构建

```powershell
npm ci
npm test
npm run dist:nsis
```

构建安装包需要 [NSIS](https://nsis.sourceforge.io/) 的 `makensis.exe`，可加进 PATH，或使用：

```powershell
powershell.exe -NoProfile -File scripts/package.ps1 -MakeNsis "C:\Program Files (x86)\NSIS\makensis.exe"
```

构建默认使用 `npm ci` 安装的 Electron 运行时；也可传入 `-ElectronRuntime` 指向本机兼容运行时目录。产物位于 `installer\`，不纳入 Git。升级或卸载前请从托盘退出同一安装副本。

| 目录 | 内容 |
| --- | --- |
| `main/` | 窗口、自启、配置存储、快捷方式与图标处理 |
| `preload/` | 渲染进程与主进程的通信接口 |
| `renderer/` | 桌面面板与应用概览 |
| `scripts/` | Windows 集成、打包和测试脚本 |
| `tests/` | 配置保存与恢复测试 |

## 许可证

项目源码采用 [MIT](LICENSE)；Electron、依赖和系统应用图标各自遵循其原有许可。
