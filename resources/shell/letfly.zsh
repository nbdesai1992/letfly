# Tells Letfly the current folder, and when a command starts and ends.
# Nothing here changes your prompt, keys or options.
typeset -g __lf_nonce="$LETFLY_NONCE" __lf_bin="$LETFLY_BIN" __lf_env="$LETFLY_ENV" __lf_set="$LETFLY_ENV_SET" __lf_ran=
unset LETFLY_NONCE LETFLY_SHELL LETFLY_ENV LETFLY_ENV_SET

__lf_escape() {
  emulate -L zsh
  local s="${1//\\/\\\\}"
  s="${s//;/\\x3b}"
  s="${s//$'\n'/\\x0a}"
  s="${s//$'\e'/\\x1b}"
  s="${s//$'\a'/\\x07}"
  REPLY="$s"
}

__lf_precmd() {
  local code=$?
  emulate -L zsh
  local REPLY
  # The environment picked for this terminal, once your own startup files are done. After this it is yours to change.
  if [[ -n "$__lf_env" ]]; then
    local pair
    for pair in "${(@f)__lf_set}"; do [[ -z "$pair" ]] || builtin export "$pair"; done
    path=("$__lf_env" "${(@)path:#$__lf_env}")
    builtin export LETFLY_ENV_BIN="$__lf_env"
    unset PYTHONHOME
    __lf_env=
  fi
  # Your own startup files may have put other folders first since the last prompt.
  [[ -z "$__lf_bin" || "$path[1]" == "$__lf_bin" ]] || path=("$__lf_bin" "${(@)path:#$__lf_bin}")
  [[ -z "$__lf_ran" ]] || builtin printf '\e]633;D;%s;%s\a' "$code" "$__lf_nonce"
  __lf_ran=
  __lf_escape "$PWD"
  builtin printf '\e]633;P;Cwd=%s;%s\a\e]633;A;%s\a' "$REPLY" "$__lf_nonce" "$__lf_nonce"
}

__lf_preexec() {
  emulate -L zsh
  local REPLY
  __lf_ran=1
  __lf_escape "$1"
  builtin printf '\e]633;E;%s;%s\a\e]633;C;%s\a' "$REPLY" "$__lf_nonce" "$__lf_nonce"
}

typeset -ga precmd_functions preexec_functions
precmd_functions+=(__lf_precmd)
preexec_functions+=(__lf_preexec)
