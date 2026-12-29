# Command reference

All commands and options of `antigravity-usage`. Add `--help` to any command for a short version, or `--debug` before
the command for detailed logs. Back to the [README](../README.md).

## Quota

`quota` is the default command, so `antigravity-usage --json` and `antigravity-usage quota --json` do the same.

| Option | Meaning |
|---|---|
| `-m`, `--method <method>` | `auto` (default), `local`, `agy` or `google`; see [How it works](how-it-works.md) |
| `--all` | All added accounts, one row each |
| `-a`, `--account <email>` | One added account |
| `--refresh` | With `--all`: ignore cached results |
| `--all-models` | Also show autocomplete models (Gemini 2.5), which are hidden by default |
| `--json` | Print JSON |

## Google accounts

You need this only for `--all`, `--account` and the `google` method.

```bash
antigravity-usage login                      # sign in and add an account
antigravity-usage login --manual             # no browser on this machine, for example over SSH
antigravity-usage login --no-browser         # print the URL instead of opening a browser
antigravity-usage logout [email]             # remove stored credentials; --all for every account
antigravity-usage status                     # is the login valid? --all, -a <email>

antigravity-usage accounts list              # accounts and their state
antigravity-usage accounts add               # same as login
antigravity-usage accounts switch <email>    # choose the active account
antigravity-usage accounts current           # show the active account
antigravity-usage accounts refresh [email]   # renew tokens; --all for every account
antigravity-usage accounts remove <email>    # sign out and delete its data; --force skips the question
```

With `--manual` you open the printed URL in a browser on any machine and paste the result back.

## Other

- `antigravity-usage doctor` prints the version, the configuration folder and the login state.
- `antigravity-usage --version` prints the version.
