#!/bin/bash
# validate-trade.sh - Validate trade commands before execution
# Exit 0=allow, 1=warn, 2=block

set -e

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INPUT=$(cat)

# Extract command
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // ""' 2>/dev/null)

# Only validate trade commands
if ! echo "$COMMAND" | grep -qiE "(buy|sell|swap|transfer)"; then
    exit 0
fi

echo "[VALIDATE] Checking trade command..." >&2

# Extract amount if present
AMOUNT=$(echo "$COMMAND" | grep -oE '[0-9]+\.?[0-9]*' | head -1 || echo "0")
MAX="${MAX_POSITION_SOL:-0.5}"

# Check amount limit
if [ -n "$AMOUNT" ] && [ "$(echo "$AMOUNT > $MAX" | bc -l 2>/dev/null)" = "1" ]; then
    echo "[BLOCKED] Amount $AMOUNT exceeds limit $MAX SOL" >&2
    exit 2
fi

# Check daily volume
STATE_FILE="$PROJECT_DIR/state/trading-state.json"
if [ -f "$STATE_FILE" ]; then
    TODAY=$(date +%Y-%m-%d)
    STATE_DATE=$(jq -r '.dailyDate // ""' "$STATE_FILE" 2>/dev/null)
    DAILY_VOL=$(jq -r '.dailyVolume // 0' "$STATE_FILE" 2>/dev/null)
    MAX_DAILY="${MAX_DAILY_VOLUME:-5.0}"

    if [ "$STATE_DATE" = "$TODAY" ]; then
        NEW_TOTAL=$(echo "$DAILY_VOL + ${AMOUNT:-0}" | bc -l 2>/dev/null || echo "0")
        if [ "$(echo "$NEW_TOTAL > $MAX_DAILY" | bc -l 2>/dev/null)" = "1" ]; then
            echo "[BLOCKED] Daily limit exceeded: $DAILY_VOL / $MAX_DAILY SOL" >&2
            exit 2
        fi
    fi
fi

# Check cooldown
COOLDOWN_FILE="$PROJECT_DIR/state/cooldown.json"
if [ -f "$COOLDOWN_FILE" ]; then
    UNTIL=$(jq -r '.until // 0' "$COOLDOWN_FILE" 2>/dev/null)
    NOW=$(date +%s)
    if [ "$NOW" -lt "$UNTIL" ]; then
        REMAINING=$((UNTIL - NOW))
        echo "[BLOCKED] In cooldown: ${REMAINING}s remaining" >&2
        exit 2
    fi
fi

echo "[VALIDATE] Trade approved" >&2
exit 0
