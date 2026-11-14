#!/usr/bin/env bash
# Runs the three WebKit desk steps against one QA classroom: seed hot before each step. Usage: run3.sh <proxyUrl> <tag>
B=$1; T=$2; L=artifacts/webkit-sac
for step in phone-fields controls phone; do
  node scripts/qa/desk-seed.mjs "$B" hot > "$L/$T-seed-$step.log" 2>&1
  s=$(date +%s)
  timeout 600 node "scripts/qa/desk-$step.mjs" "$B" "ws-$T-$step" webkit > "$L/$T-$step.log" 2>&1
  echo "$(date +%T) $T $step-webkit exit $? ($(( $(date +%s)-s ))s): $(tail -1 "$L/$T-$step.log" | cut -c1-120)"
done
