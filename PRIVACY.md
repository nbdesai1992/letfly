# Privacy

Letfly collects nothing. It has no account, no analytics and no crash reports, and it sends nothing you type, read or open anywhere. It makes one kind of request by itself: when it opens, and once a day after that, it asks GitHub whether there is a new version, and downloads it if there is. GitHub sees your IP address when that happens, as it does when you visit any page there. You can turn it off in Settings.

What it keeps is on your Mac, in `~/Library/Application Support/Letfly`, readable only by you:

- **Your settings and desk:** the folders and files you have open, what you agreed to for each folder, the full text of commands you allowed, and the first words of a message typed in the New Terminal window.
- **Each open terminal:** its last text, so that it can come back after a reboot, and the number and title of its Claude session. It goes when you close the terminal.
- **The record behind the Day page:** times, folder names and which terminal. Never what was typed, what came back or the name of a file. You can turn it off in Settings.
- **Errors:** where in its own code something went wrong. Never the words around it.

The programs you run in it, Claude Code included, have their own rules.
