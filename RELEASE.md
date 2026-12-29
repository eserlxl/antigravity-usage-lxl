# Release process

This project is not published on npm. Users install it from the `main` branch with `install.sh`.

1. Set the version without creating a tag: `npm version <x.y.z> --no-git-tag-version`. Describe the changes in
   `CHANGELOG.md`.
2. In a fresh clone, run `npm ci --include=dev && npm run lint && npm test && npm run typecheck && npm run build`.
   The type check covers the source and the tests (`tsconfig.test.json`).
3. Commit and push to `main`.
4. Run `install.sh` on a machine that has the previous version, and check `antigravity-usage --version`.
