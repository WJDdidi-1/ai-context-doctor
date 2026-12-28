# Terminal demo for the first screen of README.md and docs/README.zh-CN.md.
#
# What is recorded: the published ai-context-doctor@0.11.0, fetched by npx from
# the npm registry, run on an unmodified shallow clone of
# https://github.com/jqlang/jq at 9ec630989563aa53c5f9f3af31f82c07cba7b926.
# The two commands are typed and run for real; nothing in their output is
# typed or edited by this file.
#
# Replay with VHS 2.0.0, the version this was recorded with, from the root of
# this repository. Put a clone of jq at that commit in a directory of its own:
#
#   git init jq
#   git -C jq fetch --depth 1 https://github.com/jqlang/jq.git 9ec630989563aa53c5f9f3af31f82c07cba7b926
#   git -C jq checkout FETCH_HEAD
#   ACD_DEMO_PARENT=<the directory that contains jq> vhs docs/assets/terminal-demo.tape
#
# The three steps between Hide and Show only set a plain prompt, change into
# the directory that holds the clone (VHS 2.0.0 does not expand the variable
# itself; the shell does) and clear the screen, so the recording opens on an
# empty prompt and no local path is shown. Run the scan once before recording
# so npm already has 0.11.0 in its cache; the capture then does not include the
# download.

Output docs/assets/terminal-demo.gif

Set Shell "bash"
Set FontSize 14
Set Width 960
Set Height 950
Set Padding 24

Hide
Type "PS1='$ '" Enter
Type "cd $ACD_DEMO_PARENT" Enter
Ctrl+L
Show

Type "cd jq" Enter
Type "npx -y ai-context-doctor@0.11.0" Enter
Sleep 12s

Ctrl+L
Type "npx -y ai-context-doctor@0.11.0 --explain docs/Pipfile.lock" Enter
Sleep 9s
