# How it works

Where the numbers come from, when they are cached and what the JSON output holds. Back to the [README](../README.md).

## The two limits

Antigravity puts models into groups. The models of a group share a five-hour limit and a weekly limit, and either one
can stop you. Google's figures per model can stay at 100% while the group is already partly used, so the tables use
model figures only when the account has no group data.

When groups are available, the single-account table matches model names to group descriptions. Each model shows
its group's lowest remaining percentage and the corresponding reset time for each window. A model with no matching
group shows `N/A` for both limits and reset times. A group that matches no model gets its own row.
When two limits are equally low, the later reset time counts.

Without `--all-models`, both tables omit Gemini 2.5 autocomplete models and groups matched only by those models.
Groups shared with visible models still count. For each account, `--all` shows the lowest remaining percentage
across visible groups separately for each window. With no groups, it uses the lowest visible model figure.
Below each figure under 100% stands the time until it resets.
The `--all` table puts the account with the most quota left first and counts the lower of its two limits. Accounts
without a figure and those with an error come last. All other account lists, and `--all --json`, follow the address.
`--all-models` has no effect on JSON.

## The three methods

`-m auto`, the default, tries these methods in order and stops at the first with usable figures. A response needs
at least one quota bucket, a model with a remaining fraction or a model explicitly marked as exhausted. For
`google`, valid prompt credits alone also count. Without any of these, the method fails.

1. **`local`** asks the server of a running Antigravity IDE for model and group data.
2. **`agy`** runs `agy usage --json`, so it works with the IDE closed. Sign in to the Antigravity CLI first. It shows
   one row per group.
3. **`google`** asks the Google Cloud Code API if you have signed in with `antigravity-usage login`. Before falling
   back to Google, `auto` warns on stderr that some models and limits may be missing and explains why the IDE and
   `agy` failed. Google may omit Gemini 4 models and their quota groups.

`-m local`, `-m agy` and `-m google` select a single method with no fallback. The IDE and `agy` use their own logins,
so `--all` and `--account` ask Google, even with `-m agy`. `--all` can also show IDE figures that are still cached,
which include the Gemini limits.

## Caching

Google results and IDE figures are cached for the added account that they belong to. `agy` does not name its account,
so its figures are not cached. Single-account quota queries always fetch fresh data and can update the cache. A
response with only prompt credits does not overwrite saved model or group figures. The account list shows prompt
credits only from a fresh cache.

`quota --all` uses each account's fresh snapshot without contacting Google. A snapshot becomes stale when its
saved lifetime expires (five minutes by default) or at the first model or group bucket reset after the figures were read,
whichever comes first.

`preferences.cacheTTL` in `~/.config/antigravity-usage/config.json` sets the lifetime of snapshots saved from then on,
in seconds. The default is 300. With 0 every `--all` asks Google, and a saved snapshot only helps when that fails.

If the snapshot is missing or stale, the command asks Google. If the request fails, it can still use a stale
snapshot. It ignores entries with an invalid or future `cachedAt` timestamp or a different account email, and those that version
0.3.1 or older saved.

The `--all` table shows where saved figures came from and how long ago they were saved, as
`LOCAL (1m)` or `GOOGLE (1m)`. Below 100 columns, these appear as `L 1m` or `G 1m`.

`quota --all --refresh` skips the cache even on failure. A successful request still updates the cache. If saving
fails, the command warns and returns the fresh result.

## JSON output

For one account, `--json` prints a snapshot.

| Field | Meaning |
|---|---|
| `timestamp` | When the data was fetched |
| `method` | `local`, `agy` or `google` |
| `email` | The account, if known. Omitted for `agy` |
| `planType`, `promptCredits` | Plan and prompt credits, when available |
| `models` | Figures per model. Empty for `agy`. `remainingPercentage`, when present, goes from **0 to 1** |
| `quotaGroups` | Shared limits, if available. `remainingPercentage` goes from **0 to 100** |

Each group has `buckets` with a `bucketId`, a `window` (`5h` or `weekly`), `remainingPercentage` and, if known,
`resetTime`. A missing group or bucket means the limit is unknown.

A model with a known reset has `resetTime` and, if it was still ahead when the data was fetched, `timeUntilResetMs`. The
second does not run down in cached figures, so use `resetTime` for a countdown.

`--all --json` prints an array with one entry per account, even if every request fails. Each entry has `email`,
`isActive` and `status`. With no accounts, the command exits with `1` without printing JSON.

| `status` | Other fields |
|---|---|
| `success` | `snapshot` with the fresh result |
| `cached` | `snapshot` and `cacheAge` in whole seconds, and an `error` message if the request failed and saved figures are shown instead |
| `error` | An `error` message and no `snapshot` |
