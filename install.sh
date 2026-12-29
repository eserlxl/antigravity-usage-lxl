#!/usr/bin/env bash
# Install or update antigravity-usage-lxl as a global npm link to a dedicated clone.
set -euo pipefail

# Wrapped in main so bash has read the whole script before `git pull` rewrites it.
main() {
  local repo="${ANTIGRAVITY_USAGE_REPO:-https://github.com/eserlxl/antigravity-usage-lxl.git}"
  local dir="$HOME/.local/share/antigravity-usage" prefix="$HOME/.local" version want

  if [ -d "$dir/.git" ]; then
    git -C "$dir" pull --ff-only
  else
    git clone "$repo" "$dir"
  fi
  cd "$dir"
  npm ci --no-audit --no-fund
  npm run build

  # Before 0.3.0 the package was named antigravity-usage. Its link owns the
  # command, so npm would refuse to install the new name over it.
  if [ "$(readlink -f "$prefix/lib/node_modules/antigravity-usage")" = "$(pwd -P)" ]; then
    npm uninstall -g --prefix "$prefix" antigravity-usage --no-audit --no-fund
  fi
  npm install -g --prefix "$prefix" . --no-audit --no-fund

  want="$(node -p 'require("./package.json").version')"
  version="$("$prefix/bin/antigravity-usage" --version)"
  if [ "$version" != "$want" ]; then
    echo "error: $prefix/bin/antigravity-usage reports '$version', expected '$want'" >&2
    return 1
  fi
  echo "antigravity-usage $version installed, linked to $dir"
}

main "$@"
