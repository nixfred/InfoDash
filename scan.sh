#!/bin/sh
# InfoDash AI-session scan. Run locally (sh scan.sh) or over ssh (the plugin pipes it to `sh`).
# Prints sections: ##NOW ##AGENTS ##WS ##PROC ##SNIP ##END, which Ai.js turns into rows.
umask 077
H=$HOME; [ -n "$H" ] || H=~
T=
if command -v timeout >/dev/null 2>&1; then
  if timeout -k 1 1 true >/dev/null 2>&1; then T="timeout -k 2 4"; else T="timeout 4"; fi
fi
echo '##NOW'; date +%s
echo '##AGENTS'; A=$($T herdr agent list 2>/dev/null); printf '%s\n' "$A"
echo '##WS'; $T herdr workspace list 2>/dev/null; echo
echo '##PROC'
if [ -d "/proc/$$" ]; then
  for d in /proc/[0-9]*; do
    read -r c 2>/dev/null < "$d/comm" || continue
    case "$c" in claude|codex|gemini|grok|opencode|aider|cursor-agent|hermes)
      pid=${d##*/}
      et=$(ps -o etimes= -p "$pid" 2>/dev/null | tr -d ' ')
      [ -n "$et" ] || continue
      printf '%s\t%s\t%s\t%s\n' "$pid" "$c" "$et" "$(readlink "$d/cwd" 2>/dev/null)";;
    esac
  done
else
  TAB=$(printf '\t')
  ps -axo pid=,etime=,comm= 2>/dev/null | awk '{
    pid=$1; et=$2; sub(/^[[:space:]]*[^[:space:]]+[[:space:]]+[^[:space:]]+[[:space:]]+/, "");
    n=split($0, a, "/"); c=a[n];
    if (c ~ /^(claude|codex|gemini|grok|opencode|aider|cursor-agent|hermes)$/) printf "%s\t%s\t%s\n", pid, c, et
  }' | while IFS="$TAB" read -r pid c et; do
    cwd=
    command -v lsof >/dev/null 2>&1 && cwd=$(lsof -a -d cwd -Fn -p "$pid" 2>/dev/null | sed -n 's/^n//p' | head -1)
    printf '%s\t%s\t%s\t%s\n' "$pid" "$c" "$et" "$cwd"
  done
fi
echo '##SNIP'
C="$H/.cache/infodash"; mkdir -p "$C" 2>/dev/null; find "$C" -type f -mtime +7 -delete 2>/dev/null
for id in $(printf '%s' "$A" | grep -o '"value":"[0-9a-f][0-9a-f-]*"' | cut -d'"' -f4 | sort -u); do
  f=
  for p in "$H"/.claude/projects/*/"$id".jsonl; do
    [ -f "$p" ] && { f=$p; break; }
  done
  [ -n "$f" ] || continue
  mt=$(stat -c %Y "$f" 2>/dev/null); [ -n "$mt" ] || mt=$(stat -f %m "$f" 2>/dev/null)
  [ -n "$mt" ] || continue
  if [ -f "$C/$id" ] && [ "$(cut -f2 "$C/$id" 2>/dev/null)" = "$mt" ]; then cat "$C/$id"; continue; fi
  l=$(tail -c 2000000 "$f" 2>/dev/null | grep '"role":"assistant"' | grep '"type":"text"' | tail -1)
  md=$(printf '%s\n' "$l" | sed -nE 's/.*"model":"([^"]*)".*/\1/p' | head -1)
  tx=$(printf '%s\n' "$l" | sed -nE 's/.*"type":"text","text":"(([^"\\]|\\.)*)".*/\1/p' | head -1 | awk '{ print substr($0, 1, 300) }')
  out=$(printf '%s\t%s\t%s\t%s' "$id" "$mt" "$md" "$tx")
  printf '%s\n' "$out"
  tmp="$C/.$id.$$.tmp"
  if printf '%s\n' "$out" > "$tmp" 2>/dev/null; then mv -f "$tmp" "$C/$id" 2>/dev/null || rm -f "$tmp" 2>/dev/null; else rm -f "$tmp" 2>/dev/null; fi
done
echo '##END'
