# How it works

Where the numbers come from, when they are cached and what the JSON output holds. Back to the [README](../README.md).

## The two limits

Antigravity puts models into groups. The models of a group share a five-hour limit and a weekly limit, and either one
can stop you. The tables show these group limits. The figures that Google reports per model can stay at 100% while the
group is already partly used, so they are shown only when no group limits are available.

## The three methods

`-m auto`, the default, tries these in order and uses the first that answers:

1. **`local`** asks the server of a running Antigravity IDE. It lists every model.
2. **`agy`** runs `agy usage --json`, so it works with the IDE closed. Sign in to the Antigravity CLI first. It shows
   one row per group.
3. **`google`** asks the Google Cloud Code API. Run `antigravity-usage login` first. Google may leave out the Gemini 4
   models and the Gemini limits, so `auto` prints a warning on stderr that says why the other two failed.

`local` and `agy` report the account that the IDE or the CLI is signed in to. Only Google can report a chosen account,
so `--all` and `--account` always use it, even with `-m agy`. The bars of `--all` show the lowest value over the
groups that Google returned.

## Caching

Only `--all` reads cached results, for up to five minutes, or longer when a new request fails. `--refresh` skips the
cache. Results from `agy` are never cached, because it does not say which account they belong to.

## JSON output

`--json` prints one object:

| Field | Meaning |
|---|---|
| `timestamp` | When the data was fetched |
| `method` | Which method answered: `local`, `agy` or `google` |
| `email` | The account, if known; never set for `agy` |
| `models` | Figures per model; empty for `agy`. `remainingPercentage` goes from **0 to 1** |
| `quotaGroups` | The real limits, if available. `remainingPercentage` goes from **0 to 100** |

Each group has `buckets` with a `bucketId`, a `window` (`5h` or `weekly`), `remainingPercentage` and, if known,
`resetTime`. A missing group or bucket means unknown, not full and not empty.

`--all --json` prints a list with one entry per account: `email`, `isActive`, `status` (`success`, `cached` or
`error`) and `snapshot`, the object above. Cached entries also have `cacheAge` in seconds.
