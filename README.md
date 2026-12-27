# SSH Studio

Language: English | [中文](README.zh-CN.md)

SSH Studio is a desktop SSH workspace for working on remote machines without bouncing between a terminal, SFTP client, and editor. It combines SSH connection history, an SFTP file explorer, Monaco-based remote editing, workspace search, integrated terminals, SSH tunnels, and optional remote screen observation in a Go/Wails desktop app.

## Highlights

- Connect with password, private key, SSH agent, or Tailscale SSH.
- Browse Tailscale hosts when the local `tailscale` CLI is available.
- Verify hosts with a `known_hosts` file, or disable verification for trusted lab environments.
- Save recent connections with editable names and remembered remote workspaces.
- Browse remote folders over SFTP, then open any folder as the active workspace.
- Create, rename, delete, upload, and download remote files or folders.
- Resume interrupted transfers after comparing the existing `.sshstudio-part` bytes with the source. A mismatch restarts the transfer. Retries keep the chosen conflict policy and expire on disconnect.
- Edit remote files in Monaco with tabs, language detection, dirty-state markers, manual save, and autosave.
- Use remote TypeScript/JavaScript completion, hover, diagnostics, and go-to-definition when a language server is installed in the workspace or remote PATH.
- Saves preserve file permissions. When the remote content changes, autosave pauses for a side-by-side comparison. Open a symlink’s target directly to edit it.
- Edit UTF-8 text up to 8 MiB. For larger `.log`, `.out`, `.txt`, `.err` and `.jsonl` files, preview the last 128 KiB in a read-only tab.
- Search the workspace with remote `rg` when available, then fall back to SFTP scanning.
- Run multiple xterm.js terminals, including tabs and split terminal views.
- Keep long jobs alive across disconnects by running terminals inside remote tmux (or screen) sessions, and re-attach to sessions that are still running.
- Watch remote host resources in the status bar: per-GPU utilization, memory, temperature and power, which processes own each GPU, plus load average, RAM and free space on the workspace filesystem.
- Preview remote images (result plots, sample frames) in a zoomable tab, with optional auto refresh to follow output as a job writes it.
- Keep terminal working directories aligned with the current workspace.
- Store quick commands locally and launch them in a fresh workspace terminal.
- Manage local, remote, and dynamic SSH tunnels from saved connections.
- Use Vision Mode to start a remote virtual display and observe it through a video panel.

## Workflow

1. Start from a saved connection, a Tailscale host, or a manual SSH form.
2. Pick a remote workspace from the remembered paths or open another folder.
3. Edit files, run terminals, search the workspace, transfer files, and manage tunnels from the same window.
4. Reconnect to saved sessions when the remote connection drops unexpectedly.

Paste `ssh dev@server -p 2222` or `dev@server:2222` into Host to fill in the address, port and username. Pasted commands are never executed. Expand a saved host to pick a recent workspace. Use the explorer toolbar to create, upload or download files. Open Folder accepts a remote absolute path. Collapsing the terminal keeps sessions open, and panel sizes are saved locally.

## Requirements

- Node.js and npm for development.
- A remote host reachable by SSH/SFTP.
- Optional local `tailscale` CLI for Tailscale host discovery.
- Optional remote `rg` for faster workspace search.
- Optional remote `tmux` (or `screen`) so terminals survive a dropped connection.
- Optional remote `nvidia-smi` for GPU metrics; CPU, memory and disk are read from `/proc` and `df`.
- Optional remote `typescript-language-server` and `typescript` for TypeScript/JavaScript language intelligence.
- Optional remote `Xvfb` and `ffmpeg` with X11 capture support for Vision Mode.
- Go 1.26.12+ for the desktop backend. Linux builds need `libgtk-3-dev` and `libwebkit2gtk-4.1-dev`; Windows uses WebView2; macOS needs Xcode command line tools.

## Development

```bash
npm install
npm run dev
```

`npm run dev` starts Wails; `npm run build` creates `server/build/bin/ssh-studio` (`.exe` on Windows, `.app` on macOS). Scripts run a pinned Wails CLI without a separate installation. Set `GO=/path/to/go` to select Go. React/TypeScript remains the frontend; SSH and the desktop backend run in Go. Legacy Electron code is retained for regression comparison via `dev:electron` / `build:electron`; default builds and releases use Wails.

## Quality Checks

```bash
npm run typecheck
npm test
npm run server:test
npm run build
```

## Packaging

```bash
npm run package
npm run package:deb
npm run package:mac
npm run package:win
```

Installers are written to `release/`. Package on the target OS: Linux creates deb, macOS creates dmg/zip, and Windows creates an NSIS installer.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd+F` | Find a saved host on the connection screen. Press Enter to connect to the first match |
| `Ctrl/Cmd+F` | Filter visible names when the explorer has focus |
| `Ctrl/Cmd+B` | Toggle the explorer outside a terminal |
| `Ctrl/Cmd+Shift+O` | Open a remote folder |
| `Ctrl/Cmd+Shift+U` | Upload to the selected folder or the selected file’s parent |
| `Ctrl/Cmd` + backtick | Toggle the terminal or start a shell if none is open |
| `Ctrl/Cmd+Shift` + backtick | Start a new terminal |
| Arrows and `Enter` in the explorer | Select entries, expand folders or open files |
| `F2`, `Delete` and `Shift+F10` in the explorer | Rename, confirm deletion or open the actions menu |
| `Ctrl/Cmd+S` | Save the active editor tab |
| `Ctrl/Cmd+Shift+F` | Open global workspace search |
| `Ctrl/Cmd+Shift+P` | Open quick commands |
| `Ctrl/Cmd+Shift+T` | Open SSH tunnels |
| `Enter` in search | Run search |
| `Ctrl/Cmd+Enter` in quick command form | Add quick command |
| `Escape` in dialogs | Close the active dialog |

## Data and Security

Connections are stored under `ssh-studio` in the system configuration directory. Passwords and passphrases use AES-GCM with a local `store.key` (Unix mode 0600). First launch attempts to import legacy Electron connections; passwords encrypted by Electron `safeStorage` must be entered again. Quick commands remain in renderer `localStorage`; legacy Electron renderer preferences are not automatically migrated.

A host, port and username can have separate profiles for each authentication method. Windows coordinate changes with a file lock. The previous configuration is stored in `saved-connections.json.bak`. If the file is damaged, close all windows, preserve the damaged file, and restore `saved-connections.json` from a known-good backup. Keep the original `store.key`.

Host verification can use a `known_hosts` file. Turning host verification off is useful for disposable development hosts, but it removes SSH host identity checks.

## Search Behavior

Workspace search streams remote `rg` results and falls back to scanning files. The default cap is 200 matches. Files larger than 8 MiB are skipped. Closing the dialog cancels the active search.

## Project Layout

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

## Tech Stack

- Go and Wails v2
- React 19 and TypeScript
- Monaco Editor
- xterm.js
- `golang.org/x/crypto/ssh` and `github.com/pkg/sftp`
- `react-resizable-panels`
- lucide-react
