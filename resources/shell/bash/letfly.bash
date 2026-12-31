# Letfly's shell setup for bash, used in place of the usual login start.
# It loads the same files a login shell would, then tells Letfly the current
# folder and when a command starts and ends. Works with the bash 3.2 on every Mac.
if [ -r /etc/profile ]; then . /etc/profile; fi
for __lf_f in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
  if [ -r "$__lf_f" ]; then . "$__lf_f"; break; fi
done
unset __lf_f

__lf_nonce="$LETFLY_NONCE" __lf_bin="$LETFLY_BIN" __lf_env="$LETFLY_ENV" __lf_set="$LETFLY_ENV_SET" __lf_ready= __lf_ran= __lf_code=0
unset LETFLY_NONCE LETFLY_SHELL LETFLY_ENV LETFLY_ENV_SET

__lf_escape() {
  local s="${1//\\/\\\\}"
  s="${s//;/\\x3b}"
  s="${s//$'\n'/\\x0a}"
  s="${s//$'\e'/\\x1b}"
  __lf_out="${s//$'\a'/\\x07}"
}

__lf_before() {
  __lf_code=$?
  __lf_ready=
  return $__lf_code
}

__lf_after() {
  # The environment picked for this terminal, once your own startup files are done. After this it is yours to change.
  if [ -n "$__lf_env" ]; then
    local pair
    while IFS= read -r pair; do [ -z "$pair" ] || export "$pair"; done <<< "$__lf_set"
    PATH="$__lf_env:$PATH"
    export LETFLY_ENV_BIN="$__lf_env"
    unset PYTHONHOME
    __lf_env=
    [ -z "$__lf_bin" ] || PATH="$__lf_bin:$PATH"
  fi
  case ":$PATH:" in ":$__lf_bin:"*) ;; *) [ -z "$__lf_bin" ] || PATH="$__lf_bin:$PATH" ;; esac
  [ -z "$__lf_ran" ] || printf '\e]633;D;%s;%s\a' "$__lf_code" "$__lf_nonce"
  __lf_ran=
  __lf_escape "$PWD"
  printf '\e]633;P;Cwd=%s;%s\a\e]633;A;%s\a' "$__lf_out" "$__lf_nonce" "$__lf_nonce"
  __lf_ready=1
}

__lf_debug() {
  if [ -n "$__lf_ready" ] && [ -z "$COMP_LINE" ]; then
    case "$BASH_COMMAND" in __lf_*) return ;; esac
    __lf_ready=
    __lf_ran=1
    local line
    line="$(HISTTIMEFORMAT= builtin history 1)"
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line#*[[:space:]]}"
    __lf_escape "${line#"${line%%[![:space:]]*}"}"
    printf '\e]633;E;%s;%s\a\e]633;C;%s\a' "$__lf_out" "$__lf_nonce" "$__lf_nonce"
  fi
}

PROMPT_COMMAND="__lf_before${PROMPT_COMMAND:+; ${PROMPT_COMMAND%;}}; __lf_after"
if [ -z "$(trap -p DEBUG)" ]; then trap '__lf_debug' DEBUG; fi
