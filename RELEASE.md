# Release process

This project is not published on npm. Users install it from the `main` branch with `install.sh`.

1. Set the version without creating a tag: `npm version <x.y.z> --no-git-tag-version`.
2. Run the checks in a fresh clone: `npm ci && npm test && npm run typecheck && npm run build`.
3. Commit and push to `main`.
4. Run `install.sh` on a machine that has the previous version, and check `antigravity-usage --version`.
