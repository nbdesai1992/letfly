# Privacy

Letfly collects nothing. It has no account, no analytics and no crash reports, and nothing you type, read or open is sent anywhere by it. It makes one kind of request by itself: when it opens, and once a day after that, it asks GitHub whether there is a new version, and downloads it if there is. GitHub sees your IP address when that happens, as it does when you visit any page there. You can turn it off in Settings.

What it keeps is on your Mac, in `~/Library/Application Support/Letfly`, readable only by you: your settings, the last text of each open terminal so that it can come back after a reboot, and the record behind the Day page. That record holds times, folder names and which terminal, and never what was typed, what came back or the name of a file. If something goes wrong inside the app, it writes a line in `errors.log` in the same folder saying where in its own code that was. Nobody but you ever sees it, unless you choose to send it.

The programs you run in it, Claude Code included, have their own rules.
