#!/bin/sh
# Installs Letfly, a Mac app for people who run many terminals.
#
#   curl -fsSL https://github.com/nbdesai1992/letfly/releases/latest/download/install.sh | sh
#
# It downloads the version for your Mac, checks that it was signed by Letfly's key, and puts
# Letfly.app in Applications. It changes nothing else. To take it away again:
#
#   curl -fsSL https://github.com/nbdesai1992/letfly/releases/latest/download/install.sh | sh -s -- --uninstall

set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
export PATH

FROM=${LETFLY_FROM:-https://github.com/nbdesai1992/letfly/releases/latest/download}
TO=${LETFLY_TO:-/Applications}
DATA="$HOME/Library/Application Support/Letfly"
KEY='-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEhAPEF5NtQ03WPsLVKbjBWtp3OG2Q
KrF9FzfiRnjhgd7DsKvsHdaAnkNEwJQfAoxVHx7L/UhATwKP7JQOb+drag==
-----END PUBLIC KEY-----'

stop() {
  echo "Letfly: $1" >&2
  exit 1
}

about() {
  plutil -extract "$2" raw -o - "$1/Contents/Info.plist" 2>/dev/null
}

# Only ever touch an app that is ours, whatever it is called.
ours() {
  [ "$(about "$1" CFBundleIdentifier)" = dev.letfly.app ]
}

# Whether any program was started from this path.
running() {
  ps -axww -o command= | awk -v path="$1" 'index($0, path) == 1 { found = 1 } END { exit !found }'
}

install() {
  [ "$(uname -s)" = Darwin ] || stop "this is a Mac app."
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 13 ] || stop "it needs macOS 13 or later."
  # A terminal opened for Intel programs says x86_64 on Apple silicon too.
  if [ "$(sysctl -in hw.optional.arm64 2>/dev/null)" = 1 ]; then arch=arm64; else arch=x64; fi
  [ -d "$TO" ] && [ -w "$TO" ] || stop "you cannot add apps to $TO. Ask whoever looks after this Mac, or set LETFLY_TO to another folder."
  if [ -e "$TO/Letfly.app" ] && ! ours "$TO/Letfly.app"; then stop "$TO/Letfly.app is a different app. Nothing was changed."; fi

  tmp=$(mktemp -d "${TMPDIR:-/tmp}/letfly.XXXXXX")
  next="$TO/.Letfly.install.$$.app"
  old="$TO/.Letfly.old.$$.app"
  # If anything goes wrong, or you press Control+C, put things back as they were.
  trap 'if [ -d "$old" ] && [ ! -e "$TO/Letfly.app" ]; then mv "$old" "$TO/Letfly.app"; fi; rm -rf "$tmp" "$next"' EXIT
  trap 'exit 1' HUP INT TERM

  curl -fsSL --retry 2 -o "$tmp/SHA256SUMS" "$FROM/SHA256SUMS" || stop "the download did not work. Nothing was changed."
  curl -fsSL --retry 2 -o "$tmp/SHA256SUMS.sig" "$FROM/SHA256SUMS.sig" || stop "the download did not work. Nothing was changed."
  echo "$KEY" > "$tmp/key.pem"
  openssl dgst -sha256 -verify "$tmp/key.pem" -signature "$tmp/SHA256SUMS.sig" "$tmp/SHA256SUMS" > /dev/null 2>&1 ||
    stop "the signature is not Letfly's, so nothing was installed."

  line=$(grep -E "^[0-9a-f]{64}  Letfly-[0-9]+\.[0-9]+\.[0-9]+-mac-$arch\.zip$" "$tmp/SHA256SUMS") || stop "there is no version for this kind of Mac yet."
  sum=${line%% *}
  name=${line##* }
  version=${name#Letfly-}
  version=${version%%-*}
  # Someone could hand out an old release that has a problem since fixed. It would still be signed.
  if [ -e "$TO/Letfly.app" ]; then
    have=$(about "$TO/Letfly.app" CFBundleShortVersionString || echo 0.0.0)
    newest=$(printf '%s\n%s\n' "$have" "$version" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)
    if [ "$have" != "$version" ] && [ "$newest" = "$have" ]; then
      stop "you have $have, which is newer than $version. Nothing was changed. To go back on purpose, uninstall it first."
    fi
  fi
  echo "Downloading Letfly $version..."
  curl -fL --retry 2 --progress-bar -o "$tmp/$name" "$FROM/$name" || stop "the download did not finish. Nothing was changed."
  [ "$(shasum -a 256 "$tmp/$name" | cut -d' ' -f1)" = "$sum" ] || stop "the download is not the file that was signed, so nothing was installed."

  ditto -x -k "$tmp/$name" "$tmp/app"
  ours "$tmp/app/Letfly.app" && codesign --verify --deep --strict "$tmp/app/Letfly.app" 2> /dev/null || stop "the app is damaged. Nothing was changed."

  # Beside the old one first, so that changing over is only a change of names.
  ditto "$tmp/app/Letfly.app" "$next"
  if [ -e "$TO/Letfly.app" ]; then mv "$TO/Letfly.app" "$old"; fi
  mv "$next" "$TO/Letfly.app"
  rm -rf "$old"
  echo "Letfly $version is in $TO."
  if running "$TO/Letfly.app/Contents/MacOS/Letfly"; then
    echo "It is open now. Quit and open it again to get this version. Your terminals keep running."
  elif [ "$TO" = /Applications ]; then
    echo "Open it from there, or with: open -a Letfly"
  fi
}

uninstall() {
  [ -e "$TO/Letfly.app" ] || stop "there is no Letfly in $TO."
  ours "$TO/Letfly.app" || stop "$TO/Letfly.app is a different app. Nothing was changed."
  if running "$TO/Letfly.app/Contents/MacOS/Letfly" || running "$DATA/hosts/"; then
    stop "it is open, or still has terminals running. Choose Letfly > Quit and Close All Terminals first."
  fi
  rm -rf "$TO/Letfly.app"
  echo "Letfly is gone from $TO."
  if [ "${2:-}" = --everything ]; then
    rm -rf "$DATA" "$HOME/Library/Logs/Letfly" "$HOME/Library/Saved Application State/dev.letfly.app.savedState" "$HOME/Library/Preferences/dev.letfly.app.plist"
    echo "Its settings, its record of your days and the saved text of your terminals are gone too."
  elif [ -d "$DATA" ]; then
    echo "Its settings, the record behind the Day page and the saved text of your terminals are still in $DATA."
    echo "To remove those as well, delete that folder."
  fi
}

# Everything is read before anything runs, so half a script can never do half a job.
main() {
  case "${1:-}" in
    "") install ;;
    --uninstall) uninstall "$@" ;;
    *) stop "use it with nothing, --uninstall, or --uninstall --everything." ;;
  esac
}
main "$@"
