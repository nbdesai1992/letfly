# Letfly's shell setup for zsh.
#
# zsh reads this file first because the app points ZDOTDIR here. The first thing
# it does is remove that again, so everything after this line, including where
# your history is saved, happens exactly as it would in any other terminal.
unset ZDOTDIR

{
  [[ ! -r "${ZDOTDIR:-$HOME}/.zshenv" ]] || builtin source "${ZDOTDIR:-$HOME}/.zshenv"
} always {
  if [[ -o interactive && -r "$LETFLY_SHELL/letfly.zsh" ]]; then
    builtin source "$LETFLY_SHELL/letfly.zsh"
  fi
}
