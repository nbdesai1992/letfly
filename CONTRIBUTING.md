# Contributing

Thank you for looking. Small fixes are welcome as they are. For anything larger, or anything that changes what people see, please open an issue first.

## Getting started

You need a Mac on macOS 13 or later, and Node 22.

```sh
npm ci
npm run dev       # the app, reloading as you change it
npm test          # the rules, in a second or two
npm run verify    # everything, on the packaged app, in about two minutes
```

`npm run dev` shares its data folder with an installed Letfly. To keep them apart, set `LETFLY_DATA` to a folder of its own.

## How it is put together

Three kinds of process, with one job each:

1. **The window** (`src/renderer`) draws the interface.
2. **The app** (`src/main`) handles windows, menus, files and updates.
3. **The terminal host** (`src/host`) owns every shell. It keeps running when the app quits, updates or crashes, and runs from its own copy of the app so that an update cannot pull the floor from under it. A new version starts a new host, and the old one leaves with its last terminal.

`src/core` holds the rules they share: who is waiting for whom, what counts as read, how a desk splits, what a folder may start. It imports nothing from Electron, React or the file system. `src/mac` is the only code that needs a Mac.

## Tests

- Every rule in `src/core` has unit tests, and at least 90% of its lines are covered.
- A bug is fixed by writing the test that fails first.
- App tests drive the real app with real shells, each in a made-up home folder in `/tmp`. They never touch yours, and a check at the end makes sure.
- Tests that use real Claude Code cost real money on your own plan, so they only run when asked for: `npm run test:live-app`. They never say yes to a permission prompt.
- Please do not weaken a check to make it pass. If a check is wrong, say why.

`npm run film` takes the pictures in the README again. `node scripts/notices.mjs` updates THIRD_PARTY_NOTICES after a package changes.

## Making a release

Only someone with the signing key can do this.

1. Change the version in `package.json`, commit, and push a tag such as `v0.2.0`. GitHub tests it, builds both kinds of Mac and makes a draft.
2. `node scripts/release.mjs upload v0.2.0` builds the same tag on your Mac, signs it, and replaces what is in the draft.
3. Try it from `dist/release`, then publish the draft on GitHub.

The builds from GitHub are never signed. Anyone who can change a draft, or the build there, would otherwise be able to have an app of theirs signed as Letfly.

To sign with an Apple Developer certificate as well, set the variables described at the top of `scripts/release.mjs`.
