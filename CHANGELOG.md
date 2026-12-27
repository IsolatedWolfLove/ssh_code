# Changelog

## 1.2.0

- Search saved hosts and recent workspaces, paste SSH addresses or commands into Host, and browse for key and known_hosts files.
- Keep the connection form usable in small windows and retry encrypted keys with a masked passphrase prompt.
- Add an explorer toolbar, file name filtering, keyboard navigation, path copying and direct folder navigation.
- Arrange the editor and terminal beside a full-height explorer. Remember panel sizes and keep terminal sessions open when hidden.
- Improve keyboard focus in dialogs and fix rendering errors when switching terminals or closing a comparison.
- Update the Go toolchain to 1.26.12, SFTP to 1.13.13 and the locked frontend tools for the release dependency checks.

## 1.1.4

- Bind transfers and retries to their original SSH session, retain conflict choices, and verify partial files before resuming.
- Protect existing files during creation and rename. Preserve permissions on save and compare remote changes before overwriting.
- Prompt before closing unsaved edits and add a read-only tail preview for large logs.
- Make search cancellable, handle empty results, and correct match positions for Unicode text.
- Keep separate profiles for different authentication methods and protect connection settings with file locking and backups.
- Load Monaco on demand and add browser regression tests for editing, search and connection changes.

## 1.1.0

- Make Recent Clients use Tailscale SSH when Tailscale authentication is selected, and show each saved connection's authentication method.
- Keep existing saved connections intact when importing overlapping SSH config hosts.
- Replace the default app icon with an SSH Studio terminal and remote-connection mark across desktop packages and the interface.

## 1.0.1

- Isolate SSH Agent tests from the runner environment on macOS.
- Use native local-path expectations in SSH configuration tests on Windows.
- Report Go test failures in GitHub Actions annotations for easier diagnosis.

## 1.0.0

- Switch the default desktop runtime from Electron to Go and Wails; retain the React/TypeScript interface.
- Complete SSH/SFTP, terminal, transfers, tunnels, language-server and remote video integration.
- Add Go integration and race tests plus frontend bridge regression checks.
- Replace release automation with native Linux, macOS and Windows builds, version validation, restricted publishing permissions and SHA-256 checksums.
- Require Go 1.26.6 to include standard-library security fixes.
- Update npm dependencies to address the known vulnerabilities reported during release preparation.

Packages are not code-signed or notarized. Legacy Electron sources remain for regression coverage and optional development.
