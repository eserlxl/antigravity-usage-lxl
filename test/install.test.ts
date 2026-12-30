import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'

const command = 'antigravity-usage'
const current = 'antigravity-usage-lxl'
const script = resolve('install.sh')

const npm = `#!/bin/bash
set -eu
prefix="$HOME/.local"
modules="$prefix/lib/node_modules"
bin="$prefix/bin/antigravity-usage"
[[ "$(dirname "$PWD")" == "$prefix/share" ]]
case "$1" in
  ci)
    rm -rf node_modules
    [[ "$FAIL" != ci && " $* " == *" --include=dev "* ]]
    mkdir node_modules
    cp package.json node_modules/package.json
    ;;
  run)
    rm -rf dist
    [[ "$2" == build && "$FAIL" != build ]]
    mkdir dist
    cp "$HOME/cli" dist/index.js
    ;;
  uninstall)
    [[ "$2 $3 $4" == "-g --prefix $prefix" ]]
    rm -f "$modules/$5" "$bin"
    [[ "$FAIL" != uninstall ]]
    ;;
  install)
    [[ "$2 $3 $4 $5" == "-g --prefix $prefix ." && "$PWD" == "$prefix/share/antigravity-usage" ]]
    name=$(node -p 'require("./package.json").name')
    echo "link $(node -p 'require("./package.json").version')" >> "$HOME/log"
    mkdir -p "$modules" "$prefix/bin"
    [[ ! -L "$bin" || "$(readlink "$bin")" == *"/$name/"* ]]
    rm -f "$bin" "$modules/$name"
    [[ "$FAIL" != link ]]
    ln -s "$PWD" "$modules/$name"
    chmod +x dist/index.js
    ln -s "$modules/$name/dist/index.js" "$bin"
    ;;
  *) exit 2 ;;
esac
`

const cli = `#!/usr/bin/env node
if (process.argv[2] !== '--version') process.exit(2)
const { version } = require('../node_modules/package.json')
const step = process.argv[1] === process.env.HOME + '/.local/bin/antigravity-usage' ? 'installed' : 'built'
require('node:fs').appendFileSync(process.env.HOME + '/log', step + ' ' + version + '\\n')
console.log(process.env.FAIL === step && version === '0.3.1' ? 'wrong' : version)
if (process.env.FAIL === 'start' && step === 'built') process.exitCode = 1
`

describe.runIf(process.platform === 'linux')('install.sh', () => {
  let home: string, repo: string, share: string, dir: string, modules: string, bin: string
  let env: NodeJS.ProcessEnv

  function git(cwd: string, ...args: string[]) {
    return execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  }

  function configure(cwd: string) {
    git(cwd, 'config', 'maintenance.auto', 'false')
    git(cwd, 'config', 'commit.gpgsign', 'false')
    git(cwd, 'config', 'user.name', 'Installer Test')
    git(cwd, 'config', 'user.email', 'installer@example.com')
  }

  beforeEach(() => {
    home = homedir()
    repo = join(home, 'repo')
    share = join(home, '.local/share')
    dir = join(share, command)
    modules = join(home, '.local/lib/node_modules')
    bin = join(home, '.local/bin', command)
    env = {
      HOME: home, PATH: `${home}:/usr/bin:/bin`, NODE_ENV: 'production', ANTIGRAVITY_USAGE_REPO: repo,
      GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0'
    }
    symlinkSync(process.execPath, join(home, 'node'))
    writeFileSync(join(home, 'npm'), npm, { mode: 0o755 })
    writeFileSync(join(home, 'cli'), cli)
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    configure(repo)
    copyFileSync(script, join(repo, 'install.sh'))
    writeFileSync(join(repo, '.gitignore'), 'dist/\nnode_modules/\n')
  })

  function release(version: string, name = current) {
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name, version }))
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', version)
  }

  function install(fail = '', status = 0) {
    const result = spawnSync('bash', [existsSync(dir) ? join(dir, 'install.sh') : script], {
      cwd: home, env: { ...env, FAIL: fail }, encoding: 'utf8'
    })
    expect(result.status, result.stderr).toBe(status)
    expect(readdirSync(share), result.stderr).toEqual(existsSync(dir) ? [command] : [])
    return result.stderr
  }

  function installed(version: string, name = current) {
    expect(execFileSync(bin, ['--version'], { cwd: home, env, encoding: 'utf8' }).trim()).toBe(version)
    expect(readdirSync(modules)).toEqual([name])
    expect(realpathSync(join(modules, name))).toBe(dir)
  }

  function prepareUpdate(legacy = false) {
    release(legacy ? '0.2.9-lxl.3' : '0.3.0', legacy ? command : current)
    install()
    configure(dir)
    release('0.3.1')
    writeFileSync(join(home, 'log'), '')
  }

  it('installs and updates with production npm settings', () => {
    prepareUpdate()
    installed('0.3.0')
    install()
    installed('0.3.1')
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', 'HEAD'))
  })

  it('removes a partial first installation when linking fails', () => {
    release('0.3.1')
    install('link', 1)
    expect(existsSync(dir)).toBe(false)
    expect(readdirSync(modules)).toEqual([])
    expect(readdirSync(join(home, '.local/bin'))).toEqual([])
  })

  it('leaves an unlinked clone unlinked when its first installation fails', () => {
    release('0.3.1')
    mkdirSync(share, { recursive: true })
    git(share, 'clone', '-q', repo, dir)
    configure(dir)
    install('installed', 1)
    expect(git(dir, 'status', '--porcelain')).toBe('')
    expect(readdirSync(modules)).toEqual([])
    expect(readdirSync(join(home, '.local/bin'))).toEqual([])
  })

  it.each(['ci', 'build', 'start', 'built'])('keeps the original clone and link when %s fails', step => {
    prepareUpdate()
    const head = git(dir, 'rev-parse', 'HEAD')
    install(step, 1)
    expect(readFileSync(join(home, 'log'), 'utf8')).not.toContain('link')
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head)
    installed('0.3.0')
  })

  it.each(['link', 'installed'])('relinks and checks the previous version when %s fails', step => {
    prepareUpdate()
    install(step, 1)
    expect(readFileSync(join(home, 'log'), 'utf8')).toMatch(/link 0\.3\.1\n.*link 0\.3\.0\ninstalled 0\.3\.0\n$/s)
    installed('0.3.0')
  })

  it('updates the old repository address and replaces the pre-0.3.0 link', () => {
    prepareUpdate(true)
    git(dir, 'remote', 'set-url', 'origin', 'https://github.com/eserlxl/antigravity-usage.git')
    install()
    expect(git(dir, 'remote', 'get-url', 'origin')).toBe(repo)
    installed('0.3.1')
  })

  it.each(['uninstall', 'link', 'installed'])('restores the pre-0.3.0 command when %s fails', step => {
    prepareUpdate(true)
    install(step, 1)
    installed('0.2.9-lxl.3', command)
  })

  it.each(['INT', 'TERM'])('restores the clone on SIG%s between renames', signal => {
    prepareUpdate()
    writeFileSync(join(home, 'mv'), `#!/bin/bash
/bin/mv "$@" || exit 1
if [[ -d "$HOME/.local/share/antigravity-usage.old" ]]; then kill -${signal} "$PPID"; fi
`, { mode: 0o755 })
    install('', 1)
    installed('0.3.0')
  })

  it('recovers the only clone left by a killed update', () => {
    prepareUpdate()
    renameSync(dir, dir + '.old')
    install('ci', 1)
    installed('0.3.0')
  })

  function interrupted(legacy = false) {
    prepareUpdate(legacy)
    install()
    git(home, 'clone', '-q', repo, dir + '.old')
    unlinkSync(join(modules, current))
    unlinkSync(bin)
  }

  function backups() {
    return readdirSync(share).filter(name => name !== command)
  }

  it.each([false, true])('finishes a killed update and keeps its backup (old command left: %s)', dangling => {
    interrupted(dangling)
    if (dangling) symlinkSync(`../lib/node_modules/${command}/dist/index.js`, bin)

    const { status, stderr } = spawnSync('bash', [script], { cwd: home, env: { ...env, FAIL: '' }, encoding: 'utf8' })

    expect(status, stderr).toBe(0)
    installed('0.3.1')
    expect(backups()).toEqual([expect.stringMatching(/\.old\.\d+$/)])
    expect(stderr).toContain(backups()[0])
  })

  it('does not touch a backup when the update stops early', () => {
    interrupted()
    expect(spawnSync('bash', [script], { cwd: home, env: { ...env, FAIL: 'ci' } }).status).toBe(1)
    expect(backups()).toEqual([command + '.old'])
  })

  it.each(['', 'link'])('keeps a working command if an old file cannot be deleted (failing step: %j)', fail => {
    prepareUpdate()
    writeFileSync(join(home, 'rm'), '#!/bin/bash\nif [[ "$*" == *antigravity-usage.* ]]; then exit 1; fi\nexec /bin/rm "$@"\n', { mode: 0o755 })

    const { status } = spawnSync('bash', [script], { cwd: home, env: { ...env, FAIL: fail }, encoding: 'utf8' })

    expect(status).toBe(fail ? 1 : 0)
    installed(fail ? '0.3.0' : '0.3.1')
    expect(existsSync(dir + '.old')).toBe(false)
  })

  it('refuses local changes', () => {
    prepareUpdate()
    writeFileSync(join(dir, 'local'), 'keep')
    expect(install('', 1)).toMatch(/local changes/)
    expect(readFileSync(join(dir, 'local'), 'utf8')).toBe('keep')
    installed('0.3.0')
  })

  it('refuses a divergent branch', () => {
    prepareUpdate()
    git(dir, 'commit', '--allow-empty', '-qm', 'local')
    expect(install('', 1)).toMatch(/cannot fast-forward/)
    installed('0.3.0')
  })
})
