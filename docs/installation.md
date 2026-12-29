# Installation

How to install, update and remove `antigravity-usage`, and where it stores its files. Back to the [README](../README.md).

## Install

You need Node.js 18 or later, npm and git.

```bash
git clone https://github.com/eserlxl/antigravity-usage-lxl.git ~/.local/share/antigravity-usage
~/.local/share/antigravity-usage/install.sh
```

The script installs the dependencies, builds the tool and links the command into `~/.local/bin`, which must be on your
`PATH`. It fails if the installed command does not report the version of the clone.

Do not use `npm install -g antigravity-usage`: that name on npm belongs to the original project.

## Update

```bash
~/.local/share/antigravity-usage/install.sh
```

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
