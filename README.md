# antigravity-usage-lxl

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-20.19%2B%20%7C%2022.13%2B%20%7C%2024%2B-brightgreen.svg)](https://nodejs.org)

See how much of your Google Antigravity quota is left, in the terminal. The table shows both limits that apply to
each model, the five-hour one and the weekly one, with the time until each resets. It works with the Antigravity IDE
open or closed.

![Quota table with the five-hour and weekly limit of each model](images/quota.png)

## Contents

- [Quick start](#quick-start)
- [Install](#install)
- [Everyday use](#everyday-use)
- [Good to know](#good-to-know)
- [Documentation](#documentation)
- [Development](#development)
- [License and origin](#license-and-origin)

## Quick start

```bash
git clone https://github.com/eserlxl/antigravity-usage-lxl.git ~/.local/share/antigravity-usage
~/.local/share/antigravity-usage/install.sh
antigravity-usage
```

You need no extra login if the Antigravity IDE is running or you are signed in to the Antigravity CLI (`agy`).

## Install

You need Node.js 20.19+, 22.13+ or 24+, npm and git. `install.sh` builds and checks a copy of the clone
before linking `antigravity-usage` into `~/.local/bin`. Run it again to update. See [Installation](docs/installation.md)
for updating from an older version and for uninstalling.

## Everyday use

```bash
antigravity-usage                       # quota of the signed-in account
antigravity-usage --json                # the same for scripts
antigravity-usage login                 # add a Google account
antigravity-usage quota --all           # every added account, one row each
antigravity-usage quota -a <email>      # one added account
```

The command asks the running IDE first, then `agy`, then Google. With the IDE closed you see one row per quota group
instead of one per model. The models of a group share their limits, so no quota is hidden.

## Good to know

- **`--all` and `--account` can miss the Gemini limits.** They always ask Google, which may leave out the Gemini 4
  models and their limits. A full bar there does not prove that the Gemini quota is full.
- **`npm install -g antigravity-usage` installs a different package**: the original project, not this one.
- **Login tokens are stored unencrypted** in `~/.config/antigravity-usage/`, readable only by your user.
- **This is not a Google product.** It uses interfaces that Google does not document and can change at any time.

## Documentation

| User guides | |
|---|---|
| [Installation](docs/installation.md) | Install, update, uninstall, where files are stored |
| [Command reference](docs/cli-reference.md) | All commands and options, login without a browser |
| [How it works](docs/how-it-works.md) | The three methods, caching, JSON output |

| Maintainer docs | |
|---|---|
| [Release process](RELEASE.md) | Version, checks, publishing |

## Development

```bash
npm ci
npm run dev -- quota
npm test && npm run typecheck && npm run build
```

Tests use temporary home and config directories and a fake `agy` executable.

## License and origin

[MIT](LICENSE). This project started as a fork of
[skainguyen1412/antigravity-usage](https://github.com/skainguyen1412/antigravity-usage) and is now developed
separately. Local daemon discovery and Gemini 4 support came from Hsinchu-AI-Developer, and the weekly limits build on
[pull request #23](https://github.com/skainguyen1412/antigravity-usage/pull/23) there. The original was inspired by
[ccusage](https://github.com/ryoppippi/ccusage).
