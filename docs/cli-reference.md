# Command reference

All commands and options of `antigravity-usage`. Back to the [README](../README.md).

- Add `-h` or `--help` to any command for a short version, or run `antigravity-usage help [command]`.
- Put `--debug` before the command for detailed logs.
- `antigravity-usage -V` or `antigravity-usage --version` prints the version.

## Quota

`quota` is the default command, so `antigravity-usage --json` and `antigravity-usage quota --json` do the same.

| Option | Meaning |
|---|---|
| `-m`, `--method <method>` | `auto` (default), `local`, `agy` or `google`. See [How it works](how-it-works.md) |
| `--all` | All added Google accounts, one row each |
| `-a`, `--account <email>` | One added Google account without switching the active account |
| `--refresh` | With `--all`, skip the cache even if a request fails |
| `--all-models` | Include Gemini 2.5 autocomplete models and their groups in the tables |
| `--json` | Print a snapshot or, with `--all`, an array of account results |

`--all` and `--account` both override `--method` and ask Google. Single-account queries always fetch fresh data.

## Google accounts

Run `antigravity-usage login` to add a Google account and make it active. You need a Google login for
`quota --all`, `quota --account` and the `google` method.

| Login option | Meaning |
|---|---|
| `--no-browser` | Print the sign-in URL and wait for the local callback without opening a browser |
| `--manual` | Print the URL and prompt for the full redirect URL without starting a callback server |
| `-p`, `--port <port>` | Set the OAuth callback port to a decimal integer from 1 to 65535 |

By default, `login` opens a browser and listens on an available port on `127.0.0.1`. Over SSH, use `login --manual`,
open the printed URL on any machine and paste the entire redirect URL back, even if the page fails to load.
In manual mode the redirect URL uses port 8080 unless you specify `--port`.

```bash
antigravity-usage logout [email]             # remove the named or active account without prompting
antigravity-usage logout --all               # remove all stored logins without prompting
antigravity-usage status                     # show the active login's status
antigravity-usage status --account <email>   # one account, also -a <email>
antigravity-usage status --all               # every account

antigravity-usage accounts                   # same as accounts list
antigravity-usage accounts list              # login status, cached credits and last use
antigravity-usage accounts add               # same as login; accepts the login options above
antigravity-usage accounts switch <email>    # choose the active account
antigravity-usage accounts current           # show the active account
antigravity-usage accounts refresh [email]   # renew the named or active account's token if needed
antigravity-usage accounts refresh --all     # check every account and skip valid tokens
antigravity-usage accounts remove <email>    # delete the account and its local data
```

`accounts remove` prompts for confirmation (`[y/N]`). It accepts only `y` or `yes`, ignoring case and surrounding
spaces. Any other answer, a blank line or an interrupted prompt cancels removal and exits with `1`.
Use `--force` to skip the prompt. Without a terminal on standard input, removal exits with `1` unless you pass
`--force`.

Use `quota --all --refresh` to fetch fresh quota for every account. `accounts refresh` renews login tokens only.

## Diagnostics

`antigravity-usage doctor` prints the version, the configuration folder and the login state.

## Exit status

Commands exit with `0` on success and `1` on failure, including invalid arguments, blank or unknown account emails
and failed logins.

- `quota` and `status` reject `--all` with `-a` or `--account`. `logout` and `accounts refresh` reject `--all` with
  an email.
- A single-account quota query exits with `1` if it cannot get usable figures.
- `quota --all` exits with `1` if there are no accounts or every account fails. One fresh or cached result is enough
  for `0`, even if other accounts fail.
- `accounts refresh --all` and `logout --all` exit with `1` if any account fails and `0` if there is nothing to do.
  `accounts refresh` without an email or `--all` fails if there is no active account.
- `status`, `doctor`, `accounts list` and `accounts current` can report a missing or expired login and still exit
  with `0`. A plain `logout` with nothing to remove also exits with `0`.
