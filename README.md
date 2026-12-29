<div align="center">
    <img src="https://raw.githubusercontent.com/skainguyen1412/antigravity-usage/main/images/icon.png" alt="antigravity-usage logo" width="150" height="150">
    <h1>antigravity-usage</h1>
</div>

<p align="center">
    <a href="https://npmjs.com/package/antigravity-usage"><img src="https://img.shields.io/npm/v/antigravity-usage?color=yellow" alt="npm version" /></a>
    <a href="https://packagephobia.com/result?p=antigravity-usage"><img src="https://packagephobia.com/badge?p=antigravity-usage" alt="install size" /></a>
    <a href="https://www.npmjs.com/package/antigravity-usage"><img src="https://img.shields.io/npm/dt/antigravity-usage" alt="NPM Downloads" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
    <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg" alt="Node.js Version" /></a>
</p>

<p align="center">
A fast, lightweight, and powerful CLI tool to track your Antigravity model quota and usage. Works offline with your IDE or online with multiple Google accounts.
</p>

<p align="center">
<em>Inspired by <a href="https://github.com/ryoppippi/ccusage">ccusage</a></em>
</p>

<div align="center">
    <img src="https://raw.githubusercontent.com/skainguyen1412/antigravity-usage/main/images/banner.png" alt="Antigravity Usage Screenshot">
</div>


## Fork notes

- This fork includes local daemon discovery and Gemini 4 model support from Hsinchu-AI-Developer.
- All three methods show five-hour and weekly limits in quota tables and include `quotaGroups` in `--json` when available (based on upstream PR #23). Buckets use 0–100 and models use 0–1.
- Tests use temporary home and config directories and a fake `agy` executable.

## Quick Start (No Login Required) 🚀

If you have Antigravity running in your IDE (VSCode, JetBrains, etc.), you can check your quota immediately **without logging in**.

```bash
# Install this fork globally, linked to a dedicated clone
git clone https://github.com/eserlxl/antigravity-usage.git ~/.local/share/antigravity-usage
~/.local/share/antigravity-usage/install.sh

# Check quota immediately (uses your IDE's connection)
antigravity-usage
```

Run `~/.local/share/antigravity-usage/install.sh` again to update. It pulls, rebuilds, relinks and fails unless `antigravity-usage --version` ends in `-lxl.N`.

> **Do not install this fork from a tarball or from npm.** `npm install -g antigravity-usage` installs the upstream package, not this fork. Fork versions such as `0.2.9-lxl.1` sort below upstream `0.2.9`, so `npm update -g` silently replaces a tarball install with upstream. `npm update -g` skips the linked install above.

That's it! The tool automatically connects to your local Antigravity server to fetch the exact same data your IDE sees.

---

## Power User Guide ⚡️

Use a Google login to check **multiple accounts** or to check quota without the IDE or `agy`.

### 1. Login with Google
```bash
antigravity-usage login
```

### 1a. Manual Login (Headless/SSH)
If you are on a headless server or cannot open a browser locally:
```bash
antigravity-usage login --manual
```
Follow the on-screen instructions to paste the authentication URL into your local browser and copy the result back.

### 2. Add more accounts
```bash
antigravity-usage accounts add
```

### 3. Check everything at once
```bash
antigravity-usage quota --all
```

---

## How It Works 🛠️

By default, `antigravity-usage quota` uses `-m auto` and tries these methods in order.

1. **`local`** reads quota from the Antigravity language server in your running IDE.
2. **`agy`** runs `agy usage --json` when the IDE is closed or unavailable. Sign in to the Antigravity CLI (`agy`) to see one row per quota group, including Gemini. This works without a separate `antigravity-usage login`.
3. **`google`** calls the Google Cloud Code API if you've run `antigravity-usage login`.

`--all` and `--account` always fetch through Google, even with `-m agy`. The API can omit Gemini 4 models and the Gemini limits.

---

## Features

### 🔐 Multi-Account Management
Manage multiple Google accounts and compare quota across Personal, Work, and other accounts.
- **Check All Accounts**: Use `--all` flag to fetch and compare quota across all logged-in accounts simultaneously
- **Side-by-Side Comparison**: View quota usage and reset times for all accounts in a single table
- **Easy Switching**: Switch between accounts to use different credentials for API calls
- **Privacy Focused**: All tokens stored locally on your machine, never sent to third-party servers

### 🔌 Offline Capabilities
Designed for plane rides and spotty wifi.
- **Direct IDE Access**: Reads directly from the local server loopback.
- **Smart Fallbacks**: If the internet cuts out, it defaults to the last known state from your local IDE.

### ⚡️ Smart Caching
To keep the CLI snappy and avoid hitting API rate limits:
- Quota data is cached for **5 minutes**. Results from `agy` are never cached because it doesn't report the account email.
- Use the `--refresh` flag to force a new fetch:
    ```bash
    antigravity-usage quota --refresh
    ```


### 🎯 Focused Model View
By default, `antigravity-usage` hides "autocomplete" models (like `gemini-2.5-flash-002`) to reduce clutter, as these typically share quota with their main counterparts or are less relevant for tracking.

To see **ALL** available models, including autocomplete ones:
```bash
antigravity-usage quota --all-models
```

---

## Command Reference

### `antigravity-usage` (Default)
Alias for `quota`. Use `-m` or `--method` to select `auto` (default), `local`, `agy`, or `google`.

```bash
antigravity-usage                   # Try local, then agy, then Google
antigravity-usage --all             # Fetch ALL accounts
antigravity-usage --method local    # Force local IDE connection
antigravity-usage --method agy      # Use the Antigravity CLI's signed-in account
antigravity-usage --method google   # Use the Google Cloud Code API
antigravity-usage --all-models      # Show ALL models (including autocomplete)
antigravity-usage --json            # Output JSON for scripts
antigravity-usage --version         # Show version number
```

### `antigravity-usage --version`
Display the current version of the CLI tool.

```bash
antigravity-usage --version  # or -V
```

### `antigravity-usage accounts`
Manage your roster of Google accounts.

```bash
antigravity-usage accounts list            # Show all accounts & status
antigravity-usage accounts add             # Login a new account
antigravity-usage accounts switch <email>  # Set active account
antigravity-usage accounts remove <email>  # Logout & delete data
```

### `antigravity-usage doctor`
Troubleshoot issues with your setup. Checks env vars, auth status, and local server connectivity.

### `antigravity-usage status`
Quickly check if your auth tokens are valid or expired.

## Configuration
Data is stored in your system's standard config location:
- **macOS**: `~/Library/Application Support/antigravity-usage/`
- **Linux**: `~/.config/antigravity-usage/`
- **Windows**: `%APPDATA%/antigravity-usage/`

## Development
```bash
npm run dev -- quota --all
npm test
```

## License
MIT
