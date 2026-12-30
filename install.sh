#!/usr/bin/env bash
# Install or update antigravity-usage-lxl as a global npm link to a dedicated clone.
set -euo pipefail

# The EXIT trap can run after main's local variables have gone out of scope.
prefix="$HOME/.local"
dir="$prefix/share/antigravity-usage"
old="$dir.old"
modules="$prefix/lib/node_modules"
bin="$prefix/bin/antigravity-usage"
previous=""
tmp=""

check_version() {
  local want
  want="$(node -p 'require("./package.json").version')"
  version="$("$@" --version)" || return 1
  if [ "$version" != "$want" ]; then
    echo "error: $* reports '$version', expected '$want'" >&2
    return 1
  fi
}

prepare() {
  local changes
  if [ -e "$dir" ]; then
    if [ ! -d "$dir/.git" ]; then
      echo "error: $dir is not a git clone" >&2
      return 1
    fi
    changes="$(git -C "$dir" status --porcelain)"
    if [ -n "$changes" ]; then
      echo "error: $dir has local changes" >&2
      return 1
    fi
    cp -a "$dir/." "$tmp"
    cd "$tmp"
    if [[ "$(git config remote.origin.url)" =~ ^(https://github\.com/|git@github\.com:)eserlxl/antigravity-usage(\.git)?$ ]]; then
      git remote set-url origin "$repo"
    fi
    if ! git pull --ff-only; then
      echo "error: cannot fast-forward $dir" >&2
      return 1
    fi
  else
    git clone "$repo" "$tmp"
    cd "$tmp"
  fi
  npm ci --include=dev --no-audit --no-fund
  npm run build
  check_version node dist/index.js
}

link_and_check() {
  cd "$dir"
  if ! npm install -g --prefix "$prefix" . --no-audit --no-fund; then
    # npm itself may still be failing when we restore the previous links.
    [ -n "${1:-}" ] || return 1
    ln -sfnT "$dir" "$modules/$1"
    ln -sfnT "../lib/node_modules/$1/dist/index.js" "$bin"
  fi
  check_version "$bin"
}

rollback() {
  trap '' INT TERM
  # A signal can arrive between the two renames.
  if [ ! -d "$tmp" ]; then
    if [[ "$previous" != antigravity-usage-lxl && "$modules/antigravity-usage-lxl" -ef "$dir" ]]; then
      npm uninstall -g --prefix "$prefix" antigravity-usage-lxl --no-audit --no-fund || true
    fi
    mv -T "$dir" "$tmp"
  fi
  if [ -d "$old" ]; then
    mv -T "$old" "$dir"
    [ -z "$previous" ] || link_and_check "$previous" || true
  fi
  rm -rf "$tmp"
  exit 1
}

# Wrapped in main so bash has read the whole script before we replace its clone.
main() {
  local repo="${ANTIGRAVITY_USAGE_REPO:-https://github.com/eserlxl/antigravity-usage-lxl.git}"
  local version kept

  mkdir -p "$prefix/share"
  if [[ ! -e "$dir" && -d "$old/.git" ]]; then
    mv -T "$old" "$dir"
  fi

  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 1' INT TERM
  tmp="$(mktemp -d "$dir.tmp.XXXXXX")"
  prepare

  # A killed run can leave a backup. It may be the only working version, so it is kept.
  if [ -e "$old" ]; then
    kept="$old.$(date +%s)"
    mv -T "$old" "$kept"
    echo "kept the backup of an earlier run: $kept" >&2
  fi

  trap rollback EXIT
  if [ -d "$dir" ]; then
    if [[ "$modules/antigravity-usage" -ef "$dir" ]]; then
      previous=antigravity-usage
    elif [[ "$modules/antigravity-usage-lxl" -ef "$dir" ]]; then
      previous=antigravity-usage-lxl
    fi
    mv -T "$dir" "$old"
  fi
  mv -T "$tmp" "$dir"

  # Before 0.3.0 the old package name owned the command, blocking the new link.
  if [ "$previous" = antigravity-usage ]; then
    npm uninstall -g --prefix "$prefix" antigravity-usage --no-audit --no-fund
  fi
  # npm can be killed between removing that package and its command.
  if [[ ! -e "$bin" && "$(readlink "$bin")" == ../lib/node_modules/antigravity-usage/* ]]; then rm "$bin"; fi
  link_and_check
  trap - EXIT INT TERM
  # The update is complete, even if the old version cannot be deleted.
  if [ -d "$old" ]; then mv -T "$old" "$tmp" || true; fi
  rm -rf "$tmp" || true
  echo "antigravity-usage $version installed, linked to $dir"
}

main "$@"
