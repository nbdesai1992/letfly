# Letfly

A Mac app for people who run many terminals and mostly read what comes back.

![Four terminals working at once. One finishes and turns blue, one asks a question and turns orange, and the rest carry on in the background.](docs/letfly.gif)

An editor is arranged around the file you are changing. Letfly is arranged around whose turn it is. Up to four terminals sit on your desk, two by two, and the rest keep running in the background. When one finishes, it turns blue. When one needs you, it turns orange. ⌘J takes you to the next one.

The app in these pictures is the real one. The projects and conversations are made up.

## Install

```sh
curl -fsSL https://github.com/nbdesai1992/letfly/releases/latest/download/install.sh | sh
```

You need macOS 13 or later, on Apple silicon or Intel. The line downloads the app, checks its signature and puts it in Applications. It changes nothing else, and [you can read it first](install.sh).

Then open Letfly from Applications, choose a folder you work in, and click Claude Code. That last part needs [Claude Code](https://code.claude.com/docs) on your Mac already. Without it, everything else still works.

**Please do not download the zip in a browser.** macOS blocks browser downloads of apps that Apple has not approved, and that approval costs $99 a year, which this project does not pay for yet. Files fetched by a command are not blocked. Apple does not support this route, and could close it one day.

To remove it, choose Letfly > Quit and Close All Terminals, then:

```sh
curl -fsSL https://github.com/nbdesai1992/letfly/releases/latest/download/install.sh | sh -s -- --uninstall
```

Add `--everything` at the end to delete its settings and records too.

## What it does

**Your terminals outlive the app.** Quit it, update it or let it crash, and everything is still running when you come back. After a reboot, each terminal returns in its folder with its old text above, and offers to pick up the Claude conversation it had.

**You can tell what happened without scrolling.** Each Claude Code session has two short lists under its name, what is done and what is next, taken from Claude's own record of the session. Trace shows the whole story: each thing you asked, and what it did about it.

![The trace of a session, with each step it took](docs/trace.png)

**Any folder opens as a terminal.** Add the folders you work in to the Explorer on the left. Right-click any folder there and choose Open in Integrated Terminal, or use the small icon that shows when you point at it.

**Files are there when you need them.** Markdown, web pages, tables, pictures and PDFs are drawn. Code opens in VS Code's own editor. If an agent changes a file while you are typing in it, you are asked which version to keep. Values in `.env` files stay hidden until you ask.

![A file open beside the terminals](docs/file.png)

**Each folder remembers how it starts.** Pick a Python or Node version, a settings file, and what opens with the folder. It is saved in `.letfly/workspace.json`, so it travels with the project. Nothing in someone else's file runs until you have seen the exact commands and said yes.

**You can look back on a day.** The Day page shows when agents worked, and how long finished work waited for you.

![A day, with the time finished work sat unread in blue](docs/day.png)

## Which agents it works with

Letfly works with Claude Code, and follows it fully: finished, needs you, summaries, traces and resuming. It runs the `claude` you already have, with your own settings and sign-in, and never sends anything on your plan by itself.

Every other command-line agent runs as an ordinary terminal. If it rings the terminal bell when it is done, as many can, it turns blue too. It has no summary or trace.

Letfly is not made by Anthropic, or connected to it.

## Good to know

- It asks GitHub once a day whether there is a new version, downloads it, and waits for you to choose Restart. Terminals keep running through it. You can turn this off in Settings.
- It collects nothing. There is no account, no analytics and no crash report. See [PRIVACY.md](PRIVACY.md).
- It is for Macs only. The Mac-only code is in one folder, `src/mac`, so that others can follow.

| | |
|---|---|
| New terminal | ⌘N, or ⌃⇧\` in the folder you are in |
| Next one that is new | ⌘J |
| Go to a place on the desk | ⌘1 to ⌘4 |
| Split | ⌘\\ |
| Send to the background | ⇧⌘B |
| Explorer | ⇧⌘E |
| Find in a terminal | ⌘F |

## Build it yourself

You need Node 22.

```sh
git clone https://github.com/nbdesai1992/letfly.git
cd letfly
npm ci
npm run dev
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is laid out and how it is tested.

## License

MIT, for the source and the download. It is built from Electron, xterm.js, node-pty, Monaco and React, and learned a lot from VS Code. [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES) has all of them.
