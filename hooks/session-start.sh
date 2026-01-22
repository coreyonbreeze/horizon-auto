#!/bin/bash
# session-start.sh - Initialize trading session
# Runs on Claude Code SessionStart

set -e

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "=== HORIZON AUTO SESSION START ==="
echo ""

# Check wallet balance
if [ -n "$SOLANA_PRIVATE_KEY" ] && [ -n "$HELIUS_RPC_URL" ]; then
    BALANCE=$(curl -s "$HELIUS_RPC_URL" -X POST -H "Content-Type: application/json" \
        -d '{"jsonrpc":"2.0","id":1,"method":"getBalance","params":["'$(solana-keygen pubkey 2>/dev/null || echo "unknown")'"]}' \
        | jq -r '.result.value // 0' 2>/dev/null)

    if [ -n "$BALANCE" ] && [ "$BALANCE" != "null" ]; then
        BALANCE_SOL=$(echo "scale=4; $BALANCE / 1000000000" | bc -l 2>/dev/null || echo "unknown")
        echo "Wallet Balance: $BALANCE_SOL SOL"
    fi
fi

# Load watchlist
WATCHLIST_FILE="$PROJECT_DIR/config/watchlist.json"
if [ -f "$WATCHLIST_FILE" ]; then
    echo ""
    echo "Watchlist:"
    jq -r '.tokens[] | "  - \(.symbol): \(.strategy) (entry: \(.targets.entry // "any"), stop: \(.targets.stop // "none"))"' "$WATCHLIST_FILE" 2>/dev/null || echo "  (empty)"
fi

# Load positions
STATE_FILE="$PROJECT_DIR/state/trading-state.json"
if [ -f "$STATE_FILE" ]; then
    POSITIONS=$(jq '.positions | length' "$STATE_FILE" 2>/dev/null || echo "0")
    if [ "$POSITIONS" -gt 0 ]; then
        echo ""
        echo "Open Positions: $POSITIONS"
        jq -r '.positions[] | select(.status == "open") | "  - \(.symbol): \(.amount) @ $\(.entryPrice)"' "$STATE_FILE" 2>/dev/null || true
    fi

    DAILY_VOL=$(jq -r '.dailyVolume // 0' "$STATE_FILE" 2>/dev/null)
    echo ""
    echo "Daily Volume: $DAILY_VOL / ${MAX_DAILY_VOLUME:-5.0} SOL"
fi

# Check for pending decisions
DECISIONS_FILE="$PROJECT_DIR/logs/decisions.jsonl"
if [ -f "$DECISIONS_FILE" ]; then
    PENDING=$(grep -c "PENDING" "$DECISIONS_FILE" 2>/dev/null || echo "0")
    if [ "$PENDING" -gt 0 ]; then
        echo ""
        echo "⚠️  Pending Decisions: $PENDING"
        echo "   Review: cat logs/decisions.jsonl | grep PENDING"
    fi
fi

# Show limits
echo ""
echo "Limits:"
echo "  Max Position: ${MAX_POSITION_SOL:-0.5} SOL"
echo "  Max Daily: ${MAX_DAILY_VOLUME:-5.0} SOL"
echo "  Min Spread: ${MIN_SPREAD_BPS:-30} bps"

echo ""
echo "=== READY ==="
