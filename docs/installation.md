# Installation

How to install, update and remove `antigravity-usage`, and where it stores its files. Back to the [README](../README.md).

## Install

You need Node.js 20.19+, 22.13+ or 24+, npm and git.

```bash
git clone https://github.com/eserlxl/antigravity-usage-lxl.git ~/.local/share/antigravity-usage
~/.local/share/antigravity-usage/install.sh
```

The script installs the build tools even when `NODE_ENV=production`. It checks the built version before linking
the command into `~/.local/bin`, which must be on your `PATH`.

Do not use `npm install -g antigravity-usage`: that name on npm belongs to the original project.

## Update

```bash
~/.local/share/antigravity-usage/install.sh
```

Keep the dedicated clone clean. The installer refuses local changes and updates that cannot fast-forward.
It pulls and builds in a temporary directory beside the clone. If linking fails or the installed command reports
the wrong version, the installer restores the previous clone and checks its command again.

**From 0.2.9-lxl.3 or older**, run the command twice. The old script pulls the new version and then stops with an
error, because the package has a new name. The second run uses the new script, which replaces the old link. Your
accounts are kept.

If you ever ran `antigravity-usage wakeup install`, run `antigravity-usage wakeup uninstall` before you update. The
`wakeup` command no longer exists, so its cron entry would call a missing command.

## Uninstall

```bash
antigravity-usage logout --all
npm uninstall -g --prefix ~/.local antigravity-usage-lxl
```

Then delete `~/.local/share/antigravity-usage`.

## Where files are stored

Accounts, login tokens, cached quota and settings are kept per user:

| System | Folder |
|---|---|
| Linux | `$XDG_CONFIG_HOME/antigravity-usage/`, by default `~/.config/antigravity-usage/` |
| macOS | `~/Library/Application Support/antigravity-usage/` |
| Windows | `%APPDATA%/antigravity-usage/` |
