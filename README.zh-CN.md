# SSH Studio

语言：[English](README.md) | 中文

SSH Studio 是一个桌面端 SSH 远程工作区工具，用来把终端、SFTP 客户端和编辑器合到一个窗口里。它基于 Go 和 Wails 构建，集成 SSH 连接历史、SFTP 文件树、Monaco 远程编辑、工作区搜索、内置终端、SSH 隧道，以及可选的远程画面观察能力。

## 功能亮点

- 支持密码、私钥、SSH Agent 和 Tailscale SSH 登录。
- 本机安装 `tailscale` CLI 时，可以读取并选择 Tailscale 主机。
- 可使用 `known_hosts` 文件校验主机，也可在可信实验环境中关闭校验。
- 保存最近连接，支持重命名，并记住远程工作区路径。
- 通过 SFTP 浏览远程目录，也可以把任意远程目录打开为当前工作区。
- 支持创建、重命名、删除、上传和下载远程文件或文件夹。
- 中断的上传和下载可以续传。应用先逐段核对临时文件 `.sshstudio-part` 中的已有内容，不匹配时会从头开始。重试沿用原来的冲突处理选择，断开后清除操作记录。
- Monaco 多标签远程编辑，支持语言识别、未保存状态、手动保存和自动保存。
- 工作区或远端 PATH 安装语言服务器后，支持 TypeScript/JavaScript 补全、Hover、诊断和跳转定义。
- 保存会保留原文件权限。遇到远端内容变化，自动保存会暂停，编辑器会并排显示两个版本。要编辑符号链接，请直接打开目标文件。
- 编辑器支持不超过 8 MiB 的 UTF-8 文本。超过限制的 `.log`、`.out`、`.txt`、`.err` 和 `.jsonl` 文件可以只读预览末尾 128 KiB。
- 工作区搜索会优先使用远程 `rg`，不可用时自动退回 SFTP 扫描。
- 内置 xterm.js 终端，支持多个终端标签和终端分屏。
- 终端运行在远端 tmux（或 screen）会话中，断线后训练任务继续运行，重连后可以重新接入原会话。
- 状态栏常驻远端主机资源：每张 GPU 的利用率、显存、温度和功耗，各卡上的进程归属，以及负载、内存和工作区所在文件系统的剩余空间。
- 远程图片（结果图、样本帧）可直接在标签页中预览缩放，并可开启自动刷新，边跑边看新产出的图。
- 终端工作目录会跟随当前工作区同步。
- 本地保存快速命令，并可在新的工作区终端中运行。
- 在已保存连接中管理本地、远程和动态 SSH 隧道。
- Vision Mode 可启动远程虚拟显示，并在视频面板中观察画面。

## 使用流程

1. 从已保存连接、Tailscale 主机或手动 SSH 表单开始连接。
2. 从记住的路径中选择远程工作区，或打开另一个远程文件夹。
3. 在同一窗口里编辑文件、运行终端、搜索工作区、传输文件和管理隧道。
4. 远程连接意外断开时，可以从保存的会话快速重连。

在 Host 输入框粘贴 `ssh dev@server -p 2222` 或 `dev@server:2222`，软件会拆分地址、端口和用户名，不会执行命令。展开已保存主机右侧的箭头可选用最近的工作区。进入工作区后，在文件树上方可直接新建、上传和下载。使用 Open Folder 中的路径输入框可跳转到远程绝对路径。收起终端不会关闭会话，面板尺寸会保存在本机。

## 环境要求

- 开发环境需要 Node.js 和 npm。
- 目标机器需要可以通过 SSH/SFTP 访问。
- 可选：本机安装 `tailscale` CLI，用于 Tailscale 主机发现。
- 可选：远程机器安装 `rg`，用于更快的工作区搜索。
- 可选：远程机器安装 `tmux`（或 `screen`），让终端在断线后继续运行。
- 可选：远程机器安装 `nvidia-smi`，用于 GPU 指标；CPU、内存和磁盘通过 `/proc` 和 `df` 读取。
- 可选：远程工作区安装 `typescript-language-server` 和 `typescript`，用于 TypeScript/JavaScript 语言智能。
- 可选：远程机器安装支持 X11 捕获的 `Xvfb` 和 `ffmpeg`，用于 Vision Mode。
- 桌面后端需要 Go 1.26.12+。Linux 构建需要 `libgtk-3-dev` 和 `libwebkit2gtk-4.1-dev`；Windows 需要 WebView2；macOS 需要 Xcode 命令行工具。

## 开发

```bash
npm install
npm run dev
```

`npm run dev` 启动 Wails；`npm run build` 生成 `server/build/bin/ssh-studio`（Windows 为 `.exe`，macOS 为 `.app`）。脚本会使用固定版本 Wails CLI，无需单独安装。可用 `GO=/path/to/go` 指定 Go。前端仍为 React/TypeScript，SSH 和桌面后端使用 Go。旧 Electron 代码保留用于对照回归，可通过 `dev:electron` / `build:electron` 显式启动；默认构建和发布已切换到 Wails。

## 质量检查

```bash
npm run typecheck
npm test
npm run server:test
npm run build
```

## 打包

```bash
npm run package
npm run package:deb
npm run package:mac
npm run package:win
```

安装包输出到 `release/`。请在目标操作系统上打包：Linux 生成 deb，macOS 生成 dmg/zip，Windows 通过 NSIS 生成安装器。

## 快捷键

| 快捷键 | 操作 |
| --- | --- |
| `Ctrl/Cmd+F` | 在连接页查找主机，回车连接首个匹配项 |
| `Ctrl/Cmd+F` | 文件树聚焦时，按名称筛选已展开的列表 |
| `Ctrl/Cmd+B` | 收起或展开文件树，在终端中保留原快捷键 |
| `Ctrl/Cmd+Shift+O` | 打开远程文件夹 |
| `Ctrl/Cmd+Shift+U` | 上传到选中目录或文件所在的目录 |
| `Ctrl/Cmd` + 反引号 | 显示或收起终端，没有会话时启动终端 |
| `Ctrl/Cmd+Shift` + 反引号 | 新建终端 |
| 文件树中的方向键、`Enter` | 移动选中项、展开目录或打开文件 |
| 文件树中的 `F2`、`Delete`、`Shift+F10` | 重命名、确认删除或打开操作菜单 |
| `Ctrl/Cmd+S` | 保存当前编辑器标签 |
| `Ctrl/Cmd+Shift+F` | 打开全局工作区搜索 |
| `Ctrl/Cmd+Shift+P` | 打开快速命令 |
| `Ctrl/Cmd+Shift+T` | 打开 SSH 隧道 |
| 搜索框中按 `Enter` | 执行搜索 |
| 快速命令表单中按 `Ctrl/Cmd+Enter` | 添加快速命令 |
| 弹窗中按 `Escape` | 关闭当前弹窗 |

## 数据与安全

连接配置保存在系统配置目录下的 `ssh-studio` 文件夹中。密码和私钥口令使用 AES-GCM 加密，密钥保存在同目录的 `store.key`（Unix 权限 0600）。首次启动会尝试导入旧 Electron 连接；旧版 `safeStorage` 加密的密码需要重新输入。快速命令仍保存在界面的 `localStorage` 中，旧 Electron 界面数据不会自动迁移。

同一主机、端口和用户名可以保存多种认证方式。多个窗口通过文件锁协调写入。`saved-connections.json.bak` 保存上一次写入前的配置。如遇配置损坏，请关闭所有窗口，另存损坏的文件，再用确认可读的备份恢复 `saved-connections.json`。保留原有的 `store.key`。

主机校验可以使用 `known_hosts` 文件。关闭主机校验适合一次性开发环境，但会移除 SSH 主机身份检查。

## 搜索行为

工作区搜索优先流式读取远端 `rg` 输出，不可用时回退到文件扫描。默认最多返回 200 个匹配项，跳过超过 8 MiB 的文件。关闭搜索框会取消当前搜索。

## 项目结构

```text
server/app/       Wails API and connection lifecycle
server/internal/  Go SSH, filesystem, tunnels, terminal, LSP and media modules
server/main.go    Native desktop entry point
src/renderer/     React UI, Monaco, xterm.js and Wails bridge
src/shared/       TypeScript API contracts
src/main/         Legacy Electron implementation and regression tests
scripts/          Native build and packaging commands
release/          Generated installers
```

## 技术栈

- Go 和 Wails v2
- React 19 和 TypeScript
- Monaco Editor
- xterm.js
- `golang.org/x/crypto/ssh` 和 `github.com/pkg/sftp`
- `react-resizable-panels`
- lucide-react
