# Release process

This project is not published on npm. Users install it from the `main` branch with `install.sh`, or from the AUR package
`antigravity-usage-lxl`.

1. Set the version without creating a tag: `npm version <x.y.z> --no-git-tag-version`. Describe the changes in
   `CHANGELOG.md`.
2. In a fresh clone, run `npm ci --include=dev && npm run lint && npm test && npm run typecheck && npm run build`.
   The type check covers the source and the tests (`tsconfig.test.json`).
3. Commit and push to `main`.
4. Run `install.sh` on a machine that has the previous version, and check `antigravity-usage --version`.
5. Publish the AUR package with [aurgen](https://github.com/eserlxl/aurgen). Its settings are in
   `aur/aurgen.install.yaml`, and the generated files in `aur/` stay out of git.
   - Tag the commit: `git tag -s v<x.y.z> -m v<x.y.z>`.
   - Try the package: `aurgen local --build-only`. It builds the latest tag, so check the version it prints.
   - Create the GitHub release and the `PKGBUILD`: `aurgen aur --push-tag --notes-file <file>`.
   - Send the package: `aurgen aur-init` the first time, then `aurgen aur-deploy --verify-build`.
