# Changes

## 0.5.0

### What works differently

- `quota --all` orders accounts by their lower remaining limit instead of the five-hour limit alone, and other account lists follow the address.
- The quota table fits into an 80-column terminal, using shorter headings and wrapping long model names below 100 columns.
- The account tables show long addresses whole, on a second line where needed.
- Model rows show long reset times in days, as in `6d 23h`, like the group rows.
- When two limits are equally low, the table shows the later reset time, because the model stays blocked until then.
- `accounts refresh --all` counts refreshed and still valid accounts separately in its summary, and `accounts current` gives the next command when an account's credentials are missing or damaged.
- `accounts refresh` prints one check mark per account, and its lines start at the same column.

### New

- `accounts add` now accepts `--no-browser`, `--manual` and `--port` (`-p`), like `login`.
- `quota --all` shows upcoming resets below 100% and the source and age of saved figures.
- `quota --all` now says why it shows saved figures, in the table and as `error` in the JSON entry.
- Google rate limit errors show the requested wait time in single-account and `quota --all` output.
- When no login is available, `auto` says why the IDE and `agy` failed.
- `quota --all` fits narrower terminals by wrapping account addresses.
- `quota --help` says that `--refresh` belongs to `--all`, and where `--all` and `--account` get their figures.
- The build no longer writes the unused type file `dist/index.d.ts` and takes about a third of the time.

### Fixed

- `auto` tries `agy` when the IDE returns only prompt credits and no model or group figures.
- `quota -m google` no longer prints `Prompt credits: 0 / 0` with an empty table for an account without credits.
- When Google denies permission (HTTP 403), the message says so instead of asking for a new login.
- `logout` no longer fails when the active account is already gone. It says `Not logged in.` or removes an old tokens file.
- `doctor` masks the account address in the tokens file path.
- `logout` removes an old copy of the same login even when it has no address.
- A login with a damaged config no longer leaves behind a new account or replaces an existing login.
- Google quota still appears with a warning when the project ID cannot be saved.
- `accounts current` says when the credentials of the active account are missing and what to run.
- When input closes at a prompt, `login --manual` reports that no redirect URL was received and `accounts remove` cancels the removal.
- When `agy` hangs, `auto` and `quota -m agy` say that it timed out after 15 seconds.
- When Google returns only prompt credits after a quota request fails, `quota` warns why on stderr and keeps saved model or group figures in the cache.
- `install.sh` leaves no broken `antigravity-usage` command behind when the first installation from a clone fails at its last step.

## 0.4.1

Only the build tools changed. The command works as in 0.4.0.

- The build and test tools are updated, so installing no longer reports deprecated packages, known vulnerabilities or
  blocked install scripts. None of these tools is part of the installed command.

## 0.4.0

To update from 0.3.1 or older, follow [Update](docs/installation.md#update): run the new installer from a separate clone.

### What works differently

- Node.js 18 is no longer supported. You need 20.19+, 22.13+ or 24+.
- `accounts remove` asks first. Scripts must pass `--force`.
- `accounts list --refresh` is gone. It only printed a tip.
- `status` shows a warning sign for an account whose hourly token has expired. The next query renews it.
- A model that belongs to no quota group shows `N/A` in the table when the account has groups.

### Exit status

These cases ended with `0` before and now end with `1`:

- `quota --all` when every account fails, and `accounts refresh --all` or `logout --all` when any account fails.
- `quota` when the answer holds no usable figures.
- `logout <email>` and `status --account <email>` for an unknown account, and a `logout` that could not delete the files.
- `--all` together with an account, and extra arguments. An empty account address is now always an error.

`quota --all --refresh` no longer falls back to cached figures when a request fails.

### Fixed

- `auto` tries `agy` when the IDE answers without figures or does not finish its answer, and says why before it falls
  back to Google.
- The IDE is found among several running servers and in a very long process list.
- Each account uses its own login. Figures are cached only for the account that they belong to.
- Addresses such as `a+b@example.com` and `a_b@example.com` no longer share a folder. Old folders are renamed once.
- Files are replaced in one step, so an interrupted command cannot leave a damaged login.
- Percentages stay within their range, and a positive rest never shows as 0%.
- `install.sh` builds a new version beside the old one and returns to the old one if a step fails.
