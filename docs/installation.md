# Installation

How to install, update and remove `antigravity-usage`, and where it stores its files. Back to the [README](../README.md).

## Arch Linux

```bash
yay -S antigravity-usage-lxl
```

The [AUR package](https://aur.archlinux.org/packages/antigravity-usage-lxl) installs the command as
`/usr/bin/antigravity-usage`, and `yay` updates it. If you installed with `install.sh` before, remove that copy, or its
command in `~/.local/bin` can hide the packaged one. Your accounts stay.

```bash
npm uninstall -g --prefix ~/.local antigravity-usage-lxl
hash -r
```

Without `hash -r`, an open terminal still looks for the old command. Then delete `~/.local/share/antigravity-usage`. To remove the package, run `yay -Rs antigravity-usage-lxl`.

The sections below are for the installation with `install.sh`.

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

**From 0.3.1 or older**, run the new installer once from a separate clone. The old one updates in place, so a failed
download leaves you without a working command.

```bash
git clone https://github.com/eserlxl/antigravity-usage-lxl.git ~/antigravity-usage-new
~/antigravity-usage-new/install.sh
```

It updates the clone in `~/.local/share/antigravity-usage`, moves it to the present GitHub address and keeps your
accounts. A clone with an `origin` of your own keeps it. Then delete `~/antigravity-usage-new`. Do the same if an update was killed and
`~/.local/share/antigravity-usage/install.sh` is missing. A backup that a killed update left behind is kept as
`~/.local/share/antigravity-usage.old.<time>`. You can delete it when the command works.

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
