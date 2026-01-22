#!/bin/bash
# start.sh - Main launcher for Horizon Auto trading agent
#
# Usage:
#   ./start.sh --mode ralph          # Continuous Ralph Loop mode
#   ./start.sh --mode interactive    # Interactive Claude session
#   ./start.sh --mode scan           # Single scan (for cron)
#   ./start.sh --mode monitor        # Price monitor only (no trading)

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

# Default values
MODE="interactive"
MAX_ITERATIONS=100

# Parse arguments
while [[ $# -gt 0 ]]; do
    case $1 in
        --mode)
            MODE="$2"
            shift 2
            ;;
        --max-iterations)
            MAX_ITERATIONS="$2"
            shift 2
            ;;
        --help)
            echo "Horizon Auto - Autonomous Solana Trading Agent"
            echo ""
            echo "Usage: $0 [OPTIONS]"
            echo ""
            echo "Options:"
            echo "  --mode MODE           Operating mode (default: interactive)"
            echo "  --max-iterations N    Max Ralph Loop iterations (default: 100)"
            echo ""
            echo "Modes:"
            echo "  ralph       - Continuous Claude loop (recommended)"
            echo "  interactive - Manual Claude session"
            echo "  scan        - Single scan and exit"
            echo "  monitor     - Price monitor only"
            exit 0
            ;;
        *)
            echo "Unknown option: $1"
            exit 1
            ;;
    esac
done

# Load environment
if [ -f "$PROJECT_DIR/.env" ]; then
    set -a
    source "$PROJECT_DIR/.env"
    set +a
fi

# Validate environment
echo "=== Horizon Auto ==="
echo "Mode: $MODE"
echo ""

check_env() {
    if [ -z "${!1}" ]; then
        echo "ERROR: $1 is not set"
        return 1
    fi
    return 0
}

MISSING=0
check_env "ANTHROPIC_API_KEY" || MISSING=1

if [ "$MODE" != "monitor" ]; then
    check_env "SOLANA_PRIVATE_KEY" || MISSING=1
    check_env "HELIUS_RPC_URL" || MISSING=1
fi

if [ "$MISSING" -eq 1 ]; then
    echo ""
    echo "Copy config/.env.example to .env and fill in your keys"
    exit 1
fi

# Ensure directories
mkdir -p "$PROJECT_DIR/state" "$PROJECT_DIR/logs"

# Copy Claude settings
mkdir -p "$PROJECT_DIR/.claude"
if [ -f "$PROJECT_DIR/config/claude-settings.json" ]; then
    cp "$PROJECT_DIR/config/claude-settings.json" "$PROJECT_DIR/.claude/settings.json"
fi

cd "$PROJECT_DIR"

case $MODE in
    ralph)
        echo "Starting Ralph Loop mode..."
        echo "Max iterations: $MAX_ITERATIONS"
        echo ""

        # The Ralph Loop prompt
        RALPH_PROMPT=$(cat <<'RALPH_EOF'
You are Horizon Auto, an autonomous Solana trading agent.

## YOUR MISSION
Monitor watchlist tokens, detect trading opportunities, execute trades, and manage positions until you reach your daily profit target or exhaust iterations.

## WORKFLOW (Each Iteration)

1. **Load Current State**
   - Read state/trading-state.json for positions
   - Read config/watchlist.json for tokens
   - Check logs/decisions.jsonl for pending actions

2. **Fetch Current Prices**
   Run: curl -s "https://api.jup.ag/price/v2?ids=$(cat config/watchlist.json | jq -r '.tokens[].mint' | tr '\n' ',')" | jq

3. **Check Entry Signals**
   For each token without an open position:
   - Compare current price to entry target
   - If price <= entry target, evaluate with solana-token-analyzer
   - If safe, execute buy

4. **Check Exit Signals**
   For each open position:
   - Check stop-loss: if price <= stop, sell 100%
   - Check TP1: if price >= tp1 and status=open, sell 50%
   - Check TP2: if price >= tp2, sell remaining

5. **Execute Pending Trades**
   For each pending decision in logs/decisions.jsonl:
   - Validate safety (check limits, cooldowns)
   - Execute via: bun run src/executors/JupiterSwap.ts buy/sell
   - Log result

6. **Update State**
   - Save positions to state/trading-state.json
   - Log trades to logs/trades.jsonl
   - Update metrics

7. **Sleep and Continue**
   Wait 30 seconds, then repeat from step 1.

## RULES
- Max position: $MAX_POSITION_SOL SOL
- Max daily volume: $MAX_DAILY_VOLUME SOL
- Always validate tokens with solana-token-analyzer before buying
- Use profit-taking framework from pbc-skills
- Log ALL decisions with reasoning

## COMPLETION
Output <promise>TRADING_COMPLETE</promise> when:
- Daily profit target reached (10% of starting balance)
- All positions closed with profit
- No more opportunities detected for 10 iterations

## START NOW
Begin iteration 1. Load state and check prices.
RALPH_EOF
)

        # Start Ralph Loop via skill
        /ralph-loop "$RALPH_PROMPT" --max-iterations "$MAX_ITERATIONS" --completion-promise "TRADING_COMPLETE"
        ;;

    interactive)
        echo "Starting interactive mode..."
        echo ""

        claude -p "
You are Horizon Auto in interactive mode.

Current state:
$(cat state/trading-state.json 2>/dev/null || echo '{}')

Watchlist:
$(cat config/watchlist.json 2>/dev/null || echo '{"tokens":[]}')

Available commands:
- Fetch prices: curl the Jupiter API
- Analyze token: Use solana-token-analyzer skill
- Buy token: bun run src/executors/JupiterSwap.ts buy <mint> <amount>
- Sell token: bun run src/executors/JupiterSwap.ts sell <mint> <amount>
- Check positions: cat state/trading-state.json
- View trades: cat logs/trades.jsonl

How can I help you trade today?
"
        ;;

    scan)
        echo "Running single scan..."

        claude -p "
Execute single trading scan.

1. Load watchlist from config/watchlist.json
2. Fetch current prices from Jupiter
3. Check for entry/exit signals
4. Log any opportunities to logs/decisions.jsonl
5. Report summary

Output JSON with: {tokens_checked, opportunities_found, pending_actions}
" --dangerously-skip-permissions --output-format json > state/last-scan.json 2>&1

        echo "Scan complete. Results:"
        cat state/last-scan.json | jq 2>/dev/null || cat state/last-scan.json
        ;;

    monitor)
        echo "Starting price monitor only..."
        bun run src/index.ts
        ;;

    *)
        echo "Unknown mode: $MODE"
        exit 1
        ;;
esac
