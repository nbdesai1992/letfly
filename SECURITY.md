# Security

Letfly runs shells, reads files and updates itself, so a mistake here matters.

**To report a problem,** please use [a private report](https://github.com/nbdesai1992/letfly/security/advisories/new) rather than a public issue. Say what you did, what happened, and what you expected.

Only the newest version gets fixes.

## What it is built to do

- **Opening a folder runs nothing.** Not from its settings file, its git configuration, its environments or a file you preview.
- **A folder's commands need a yes, which covers exactly the commands you were shown.** If one changes, you are asked again.
- **A settings file such as `.env` needs a yes, which covers the names in it.** A name that is added later is left out until you choose the file again. A value can change without a question. Names that decide which programs run, such as PATH, are never taken from a file.
- **An environment inside a folder, such as `.venv`, needs one pick.** After that its programs come first in terminals there, and Letfly does not check whether they change. Neither does any other terminal.
- **Previews are pictures.** Web pages run no scripts, submit nothing and load nothing from the internet. Markdown is never turned into HTML. A link in a terminal that says one address and goes to another asks first.
- **Only your user can reach the terminals.** The part that owns them listens on a socket in a private folder, and asks for a random key. Programs running as you can do what you can do, and Letfly does not try to stop them.
- **Values from `.env` files** go to the shell you chose them for, and Letfly does not write them down. If a program prints one, it is part of that terminal's text, which is saved.

## Updates

The app installs a release only if its list of checksums is signed with Letfly's key, the app matches the list, and it is newer than the one you have. Releases are built and signed on the maintainer's own Mac. The key is not on GitHub.

Some limits, said plainly:

- **The install line trusts GitHub.** The script checks the app's signature, but the script itself is only as safe as this repository. That is so for every project installed this way. You can [read it](install.sh) first.
- **Someone who took over the releases page could not send you a changed app, but could hide a new one from you.**
- **The part that owns your terminals is replaced when its last terminal closes**, since replacing it sooner would end them. After an important fix, use Letfly > Quit and Close All Terminals once.
- **It is not signed by Apple**, so macOS cannot take a bad version back for you.

## If the signing key is ever lost or stolen

This is the worst case, since every installed copy trusts that key. The plan: take all releases down, say so at the top of the README, publish a version with a new key, and ask everyone to run the install line again, since old copies cannot be told to trust a new key.
