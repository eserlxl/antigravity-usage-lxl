#!/usr/bin/env bash
# Install or update this fork as a global npm link to a dedicated clone.
# A linked install survives `npm update -g`. A tarball install does not: fork
# versions (0.2.9-lxl.N) sort below upstream 0.2.9, so npm replaces them.
set -euo pipefail

# Wrapped in main so bash has read the whole script before `git pull` rewrites it.
main() {
  local repo="${ANTIGRAVITY_USAGE_REPO:-https://github.com/eserlxl/antigravity-usage.git}"
  local dir="$HOME/.local/share/antigravity-usage" prefix="$HOME/.local" version

  if [ -d "$dir/.git" ]; then
    git -C "$dir" pull --ff-only
  else
    git clone "$repo" "$dir"
  fi
  cd "$dir"
  npm ci --no-audit --no-fund
  npm run build
  npm install -g --prefix "$prefix" . --no-audit --no-fund

  version="$("$prefix/bin/antigravity-usage" --version)"
  case "$version" in
    *-lxl.*) echo "antigravity-usage $version installed, linked to $dir" ;;
    *) echo "error: expected a -lxl fork version, got '$version'" >&2; return 1 ;;
  esac
}

main "$@"
