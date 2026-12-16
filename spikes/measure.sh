#!/usr/bin/env bash
# Repeat keyed evals and collect the score lines (single runs swing by ~3 bugs).
# Usage: bash spikes/measure.sh <out-dir> <runs> "<eval args>" ["<eval args>" ...]
# Example: bash spikes/measure.sh /tmp/m 3 "--app market --bugs on" "--bugs b"
set -u
out="$1"; runs="$2"; shift 2
mkdir -p "$out"
for args in "$@"; do
  tag=$(echo "$args" | tr ' -' '__' | tr -s '_')
  for i in $(seq 1 "$runs"); do
    log="$out/${tag}_${i}.log"
    node --env-file=.env apps/cli/dist/index.js eval $args > "$log" 2>&1
    score=$(grep -hE "^Recall:|^Functional recall|^Clean app" "$log" | tr '\n' ' ')
    run=$(grep -hE "^Run:" "$log" | head -1)
    echo "$args #$i | $score| $run" | tee -a "$out/summary.txt"
  done
done
