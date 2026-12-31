# Security

Letfly runs shells, reads files and updates itself, so a mistake here matters.

**To report a problem,** please use [a private report](https://github.com/nbdesai1992/letfly/security/advisories/new) rather than a public issue. Say what you did, what happened, and what you expected.

Only the newest version gets fixes.

## What it promises

- **Opening a folder runs nothing.** Not from its settings file, its git configuration, its environments or a file you preview. Commands and programs that come with a folder need a yes, which covers exactly what was shown.
- **Previews are pictures.** Web pages run no scripts, submit nothing and load nothing from the internet. Markdown is never turned into HTML.
- **Only your user can reach the terminals.** The part that owns them listens on a socket in a private folder, and asks for a random key. Your own programs, running as you, can do what you can do, and Letfly does not try to stop them.
- **Updates are signed.** The app and the install script refuse a release whose list of checksums is not signed with Letfly's key, and any file that does not match the list. The private key is not on GitHub.
- **Values from `.env` files** go to the shell you chose them for. They are not written to disk, logged, or put where another user could list them.

## If the signing key is ever lost or stolen

The key is what every installed copy trusts, so this is the worst case. The plan: take all releases down, say so at the top of the README, publish a version with a new key, and ask everyone to run the install line again, since old copies cannot be told to trust a new key.
