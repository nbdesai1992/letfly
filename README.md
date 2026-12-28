# Letfly

A Mac app for people who run many terminals and mostly read what comes back. Up to four terminals sit on your desk, two by two. The rest keep running in the background until you want them. Your folders are on the left, and any of them opens as a terminal with one click. Close the app, update it or restart it, and everything is still running when you come back.

Built from the same open source parts as VS Code. MIT license, for the source and the app. It collects nothing.

## Working on it

You need Node 22 and a Mac on macOS 13 or later.

```sh
npm ci
npm run dev       # the app, reloading as you change it
npm test          # the rules, in a second or two
npm run verify    # everything: types, lint, unit, app tests on the packaged app, speed and memory limits
```

- `src/core` holds the rules, with no Electron, React or files in it. Every rule has unit tests.
- `src/host` owns the shells. It is a separate program that keeps running when the app is closed.
- `src/main` is the app itself, and `src/renderer` is what you see.
- `src/mac` is the only code that needs a Mac.

Tests use made-up home folders in `/tmp` and never touch yours.
