#!/bin/bash
# audit-trade.sh - Log trade executions

set -e

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOGS_DIR="$PROJECT_DIR/logs"
STATE_DIR="$PROJECT_DIR/state"

mkdir -p "$LOGS_DIR" "$STATE_DIR"

INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null)
OUTPUT=$(echo "$INPUT" | jq -r '.tool_output // ""' 2>/dev/null)
EXIT_CODE=$(echo "$INPUT" | jq -r '.exit_code // 0' 2>/dev/null)

# Only audit trade commands
if ! echo "$COMMAND" | grep -qiE "(buy|sell|swap)"; then
    exit 0
fi

TIMESTAMP=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# Extract trade details
AMOUNT=$(echo "$COMMAND" | grep -oE '[0-9]+\.?[0-9]*' | head -1 || echo "0")
ACTION=$(echo "$COMMAND" | grep -oiE "(buy|sell|swap)" | head -1 | tr '[:upper:]' '[:lower:]' || echo "unknown")

# Log to trades.jsonl
LOG_ENTRY=$(jq -n \
    --arg ts "$TIMESTAMP" \
    --arg cmd "$COMMAND" \
    --arg action "$ACTION" \
    --arg amount "$AMOUNT" \
    --arg exit "$EXIT_CODE" \
    '{timestamp: $ts, action: $action, amount: $amount, exitCode: $exit, command: $cmd}')

echo "$LOG_ENTRY" >> "$LOGS_DIR/trades.jsonl"

# Update daily volume
STATE_FILE="$STATE_DIR/trading-state.json"
TODAY=$(date +%Y-%m-%d)

if [ -f "$STATE_FILE" ]; then
    STATE=$(cat "$STATE_FILE")
    STATE_DATE=$(echo "$STATE" | jq -r '.dailyDate // ""')
    DAILY_VOL=$(echo "$STATE" | jq -r '.dailyVolume // 0')

    if [ "$STATE_DATE" = "$TODAY" ]; then
        NEW_VOL=$(echo "$DAILY_VOL + ${AMOUNT:-0}" | bc -l 2>/dev/null || echo "$DAILY_VOL")
    else
        NEW_VOL="${AMOUNT:-0}"
    fi

    echo "$STATE" | jq ".dailyVolume = $NEW_VOL | .dailyDate = \"$TODAY\"" > "$STATE_FILE"
fi

# Track failures for circuit breaker
if [ "$EXIT_CODE" != "0" ]; then
    FAILURES_FILE="$STATE_DIR/failures.json"
    FAILURES=$(jq -r '.count // 0' "$FAILURES_FILE" 2>/dev/null || echo "0")
    FAILURES=$((FAILURES + 1))
    echo "{\"count\": $FAILURES, \"last\": \"$TIMESTAMP\"}" > "$FAILURES_FILE"

    if [ "$FAILURES" -ge 3 ]; then
        COOLDOWN=${COOLDOWN_AFTER_LOSS:-300}
        UNTIL=$(($(date +%s) + COOLDOWN))
        echo "{\"until\": $UNTIL, \"reason\": \"$FAILURES failures\"}" > "$STATE_DIR/cooldown.json"
        echo "[AUDIT] Cooldown activated: $COOLDOWN seconds" >&2
    fi
else
    echo "{\"count\": 0}" > "$STATE_DIR/failures.json" 2>/dev/null || true
fi

echo "[AUDIT] Logged: $ACTION $AMOUNT @ $TIMESTAMP" >&2
exit 0
