# Horizon Auto

Autonomous Solana trading agent combining real-time price monitoring with Claude-powered strategy decisions.

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         HORIZON AUTO STACK                              │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  ┌────────────────────┐        ┌─────────────────────────────┐         │
│  │   Price Monitor    │        │      Claude Agent           │         │
│  │   (Always-On)      │◀──────▶│   (Ralph Loop Powered)      │         │
│  │                    │        │                             │         │
│  │  • Jupiter 500ms   │        │  • Token Analysis           │         │
│  │  • Multi-DEX       │        │  • Strategy Classification  │         │
│  │  • Event-driven    │        │  • Trade Decisions          │         │
│  └─────────┬──────────┘        │  • Profit-Taking Rules      │         │
│            │                   └──────────────┬──────────────┘         │
│            │                                  │                         │
│            ▼                                  ▼                         │
│  ┌─────────────────────────────────────────────────────────────┐       │
│  │                   Trade Executor                            │       │
│  │                                                             │       │
│  │  • Jupiter Swap API (no program needed)                     │       │
│  │  • Jito MEV protection                                      │       │
│  │  • Slippage management                                      │       │
│  │  • Transaction signing                                      │       │
│  └─────────────────────────────────────────────────────────────┘       │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

## Features

- **Real-time Price Monitoring**: 500ms Jupiter price polling
- **Claude-Powered Strategy**: AI-driven buy/sell decisions
- **Continuous Operation**: Ralph Loop keeps agent running indefinitely
- **Risk Management**: Built-in stop-loss, position limits, cooldowns
- **Profit-Taking**: Automated exits at configurable targets
- **Audit Trail**: Complete logging of all decisions and trades

## Quick Start

### Prerequisites

```bash
# Install Bun (faster than Node.js)
curl -fsSL https://bun.sh/install | bash

# Install Claude Code
npm install -g @anthropic-ai/claude-code
```

### Setup

```bash
# Clone and install
git clone https://github.com/coreyonbreeze/horizon-auto.git
cd horizon-auto
bun install

# Configure environment
cp config/.env.example .env
# Edit .env with your keys

# Initialize Claude workspace
./scripts/init.sh
```

### Run the Agent

```bash
# Start in autonomous mode (Ralph Loop)
./scripts/start.sh --mode ralph

# Or start in interactive mode
./scripts/start.sh --mode interactive

# Or run a single scan
./scripts/start.sh --mode scan
```

## Configuration

### Environment Variables

```bash
# Required
SOLANA_PRIVATE_KEY=         # Base58 wallet private key
HELIUS_RPC_URL=             # Helius RPC endpoint
ANTHROPIC_API_KEY=          # Claude API key

# Trading Parameters
MIN_SPREAD_BPS=30           # Minimum spread for opportunities
MAX_POSITION_SOL=0.5        # Maximum position size
JITO_TIP_PERCENT=50         # Jito tip percentage
GAS_RESERVE_SOL=0.05        # Reserved for gas

# Safety Limits
MAX_DAILY_VOLUME=5.0        # Maximum daily trading volume
MAX_OPEN_POSITIONS=3        # Maximum concurrent positions
COOLDOWN_AFTER_LOSS=300     # Cooldown after losses (seconds)
```

### Watchlist

Edit `config/watchlist.json`:

```json
{
  "tokens": [
    {
      "symbol": "RALPH",
      "mint": "CxWPdDBqxVo3fnTMRTvNuSrd4gkp78udSrFvkVDBAGS",
      "strategy": "swing",
      "targets": {
        "entry": 0.0001,
        "tp1": 0.00015,
        "tp2": 0.0002,
        "stop": 0.00008
      }
    }
  ]
}
```

## Operating Modes

### 1. Ralph Loop Mode (Recommended)

Runs Claude continuously with automatic restart:

```bash
./scripts/start.sh --mode ralph --max-iterations 100
```

The agent will:
1. Monitor watchlist tokens every 30 seconds
2. Analyze opportunities using solana-token-analyzer skill
3. Execute trades that pass validation
4. Manage positions (stop-loss, take-profit)
5. Loop until completion or max iterations

### 2. Interactive Mode

Manual control with Claude assistance:

```bash
./scripts/start.sh --mode interactive
```

Useful for:
- Adding/removing tokens from watchlist
- Analyzing specific tokens
- Manual trade execution
- Strategy adjustments

### 3. Scheduled Mode

For cron jobs:

```bash
# Every 5 minutes
*/5 * * * * /path/to/scripts/start.sh --mode scan
```

## Trading Strategies

### Swing Trading

For tokens meeting safety criteria:

```
Entry: Price reaches entry target
Exit: Scale out at TP1 (50%), TP2 (50%)
Stop: Exit if price falls below stop level
```

### Momentum Trading

For high-volatility tokens:

```
Entry: Price up >10% in 1 hour with volume
Exit: Trail stop at -15% from high
```

### Mean Reversion

For established tokens:

```
Entry: Price >20% below 7-day average
Exit: Price returns to average
Stop: -15% from entry
```

## Project Structure

```
horizon-auto/
├── src/
│   ├── monitors/           # Price monitoring
│   │   ├── JupiterMonitor.ts
│   │   └── PriceState.ts
│   ├── executors/          # Trade execution
│   │   ├── JupiterSwap.ts
│   │   └── JitoSubmitter.ts
│   ├── strategy/           # Strategy logic
│   │   ├── SignalGenerator.ts
│   │   └── PositionManager.ts
│   ├── wallet/             # Wallet management
│   │   └── WalletManager.ts
│   ├── utils/              # Utilities
│   │   └── logger.ts
│   └── index.ts            # Entry point
├── config/
│   ├── .env.example        # Environment template
│   ├── watchlist.json      # Token watchlist
│   └── settings.json       # Trading settings
├── hooks/                  # Claude Code hooks
│   ├── session-start.sh
│   ├── validate-trade.sh
│   └── audit-trade.sh
├── scripts/
│   ├── start.sh            # Main launch script
│   ├── init.sh             # Initialize workspace
│   └── analyze-token.sh    # Analyze single token
├── .claude/
│   ├── settings.json       # Claude Code settings
│   └── skills/             # Local skills
├── state/                  # Runtime state
├── logs/                   # Trade logs
├── package.json
└── README.md
```

## Claude Skills Integration

This project uses skills from [pbc-skills](https://github.com/coreyonbreeze/pbc-skills):

- **solana-token-analyzer**: Token security and risk analysis
- **solana-trading-agent**: Trading execution and strategy

Skills are loaded automatically via `.claude/settings.json`.

## Safety Features

### Position Limits
- Maximum single trade: 0.5 SOL
- Maximum daily volume: 5 SOL
- Maximum open positions: 3

### Circuit Breakers
- 3 consecutive failures = 5 minute cooldown
- API rate limit tracking
- Auto-recovery with exponential backoff

### Validation Hooks
- Pre-trade validation (amount, token approval)
- Post-trade audit logging
- Session state persistence

## Monitoring

### Logs

```bash
# View trade log
tail -f logs/trades.jsonl | jq

# View audit log
tail -f logs/audit.log

# View decisions
tail -f logs/decisions.jsonl | jq
```

### Metrics

```bash
# View current metrics
cat state/metrics.json | jq
```

## Development

```bash
# Run in development mode
bun run dev

# Type check
bun run typecheck

# Lint
bun run lint
```

## Related Projects

- [Horizon](https://github.com/coreyonbreeze/horizon) - Arbitrage bot (source of price monitoring)
- [pbc-skills](https://github.com/coreyonbreeze/pbc-skills) - Claude Code skills
- [Night Shift](https://github.com/coreyonbreeze/night-shift) - Continuous Claude execution

## License

MIT
