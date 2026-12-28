# Tells Letfly the current folder, and when a command starts and ends.
status is-interactive; or exit
set -q LETFLY_NONCE; or exit

set -g __lf_nonce $LETFLY_NONCE
set -g __lf_bin $LETFLY_BIN
set -e LETFLY_NONCE
set -e LETFLY_SHELL
if set -q LETFLY_XDG_DATA_DIRS
    test -n "$LETFLY_XDG_DATA_DIRS"; and set -gx XDG_DATA_DIRS $LETFLY_XDG_DATA_DIRS; or set -e XDG_DATA_DIRS
    set -e LETFLY_XDG_DATA_DIRS
end

function __lf_escape
    string replace -a '\\' '\\\\' -- $argv[1] | string replace -a ';' '\\x3b' | string join '\\x0a' | string replace -a \e '\\x1b' | string replace -a \a '\\x07'
end

function __lf_prompt --on-event fish_prompt
    if test -n "$__lf_bin"; and test "$PATH[1]" != "$__lf_bin"
        set -gx PATH $__lf_bin (string match -v -- $__lf_bin $PATH)
    end
    printf '\e]633;P;Cwd=%s;%s\a\e]633;A;%s\a' (__lf_escape $PWD) $__lf_nonce $__lf_nonce
end

function __lf_preexec --on-event fish_preexec
    printf '\e]633;E;%s;%s\a\e]633;C;%s\a' (__lf_escape "$argv[1]") $__lf_nonce $__lf_nonce
end

function __lf_postexec --on-event fish_postexec
    printf '\e]633;D;%s;%s\a' $status $__lf_nonce
end
