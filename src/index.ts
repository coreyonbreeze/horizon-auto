/**
 * Horizon Auto - Main Entry Point
 *
 * This file provides the core trading loop that integrates:
 * - Jupiter price monitoring
 * - Trade execution
 * - Position management
 *
 * For Claude integration, use the scripts/start.sh launcher.
 */

import { JupiterMonitor, formatPrice } from './monitors/JupiterMonitor';
import { JupiterSwap, loadWallet } from './executors/JupiterSwap';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

// Configuration
const CONFIG_DIR = join(import.meta.dir, '..', 'config');
const STATE_DIR = join(import.meta.dir, '..', 'state');
const LOGS_DIR = join(import.meta.dir, '..', 'logs');

// Ensure directories exist
[STATE_DIR, LOGS_DIR].forEach(dir => {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
});

interface Token {
  symbol: string;
  mint: string;
  strategy: 'swing' | 'momentum' | 'arbitrage';
  targets?: {
    entry?: number;
    tp1?: number;
    tp2?: number;
    stop?: number;
  };
}

interface Watchlist {
  tokens: Token[];
}

interface Position {
  id: string;
  mint: string;
  symbol: string;
  entryPrice: number;
  entryTime: string;
  amount: number;
  solInvested: number;
  targets: {
    tp1?: number;
    tp2?: number;
    stop?: number;
  };
  status: 'open' | 'partial' | 'closed';
}

interface TradingState {
  positions: Position[];
  dailyVolume: number;
  dailyDate: string;
  lastScan: string;
}

/**
 * Load watchlist from config
 */
function loadWatchlist(): Watchlist {
  const path = join(CONFIG_DIR, 'watchlist.json');
  if (!existsSync(path)) {
    return { tokens: [] };
  }
  return JSON.parse(readFileSync(path, 'utf-8'));
}

/**
 * Load trading state
 */
function loadState(): TradingState {
  const path = join(STATE_DIR, 'trading-state.json');
  if (!existsSync(path)) {
    return {
      positions: [],
      dailyVolume: 0,
      dailyDate: new Date().toISOString().split('T')[0],
      lastScan: '',
    };
  }
  return JSON.parse(readFileSync(path, 'utf-8'));
}

/**
 * Save trading state
 */
function saveState(state: TradingState): void {
  const path = join(STATE_DIR, 'trading-state.json');
  writeFileSync(path, JSON.stringify(state, null, 2));
}

/**
 * Log a trade
 */
function logTrade(trade: Record<string, unknown>): void {
  const path = join(LOGS_DIR, 'trades.jsonl');
  const entry = JSON.stringify({ ...trade, timestamp: new Date().toISOString() });
  if (existsSync(path)) {
    writeFileSync(path, readFileSync(path, 'utf-8') + entry + '\n');
  } else {
    writeFileSync(path, entry + '\n');
  }
}

/**
 * Log a decision
 */
function logDecision(decision: Record<string, unknown>): void {
  const path = join(LOGS_DIR, 'decisions.jsonl');
  const entry = JSON.stringify({ ...decision, timestamp: new Date().toISOString() });
  if (existsSync(path)) {
    writeFileSync(path, readFileSync(path, 'utf-8') + entry + '\n');
  } else {
    writeFileSync(path, entry + '\n');
  }
}

/**
 * Main trading loop
 */
async function main() {
  console.log('=== Horizon Auto ===');
  console.log('');

  // Load configuration
  const watchlist = loadWatchlist();
  if (watchlist.tokens.length === 0) {
    console.log('No tokens in watchlist. Add tokens to config/watchlist.json');
    process.exit(1);
  }

  console.log(`Watchlist: ${watchlist.tokens.map(t => t.symbol).join(', ')}`);

  // Load state
  let state = loadState();

  // Reset daily volume if new day
  const today = new Date().toISOString().split('T')[0];
  if (state.dailyDate !== today) {
    state.dailyVolume = 0;
    state.dailyDate = today;
  }

  // Load wallet
  let wallet;
  try {
    wallet = loadWallet();
    console.log(`Wallet: ${wallet.publicKey.toString().slice(0, 8)}...`);
  } catch (error) {
    console.error('Failed to load wallet:', error);
    process.exit(1);
  }

  // Initialize executor
  const executor = new JupiterSwap({
    wallet,
    rpcUrl: process.env.HELIUS_RPC_URL || 'https://api.mainnet-beta.solana.com',
    jitoTipPercent: parseInt(process.env.JITO_TIP_PERCENT || '50'),
    maxSlippageBps: parseInt(process.env.MAX_SLIPPAGE_BPS || '100'),
    useJito: process.env.USE_JITO !== 'false',
  });

  // Initialize price monitor
  const mints = watchlist.tokens.map(t => t.mint);
  const monitor = new JupiterMonitor(mints, 500, 0.002);

  // Track prices for decision making
  const priceHistory: Map<string, number[]> = new Map();
  const MAX_HISTORY = 60; // 30 seconds at 500ms

  // Handle price updates
  monitor.on('priceUpdate', (priceState) => {
    const history = priceHistory.get(priceState.mint) || [];
    history.push(priceState.price);
    if (history.length > MAX_HISTORY) history.shift();
    priceHistory.set(priceState.mint, history);
  });

  // Handle significant price changes
  monitor.on('significantChange', async (priceState) => {
    const token = watchlist.tokens.find(t => t.mint === priceState.mint);
    if (!token) return;

    console.log(`\n🔔 ${token.symbol}: ${formatPrice(priceState.previousPrice)} → ${formatPrice(priceState.price)} (${(priceState.changePercent * 100).toFixed(2)}%)`);

    // Check for entry conditions
    const position = state.positions.find(p => p.mint === token.mint && p.status === 'open');

    if (!position && token.targets?.entry) {
      // Check if price hit entry target
      if (priceState.price <= token.targets.entry) {
        console.log(`📈 Entry signal for ${token.symbol} at ${formatPrice(priceState.price)}`);

        logDecision({
          type: 'entry_signal',
          token: token.symbol,
          mint: token.mint,
          price: priceState.price,
          target: token.targets.entry,
          action: 'PENDING_CLAUDE_APPROVAL',
        });

        // In autonomous mode, this would execute
        // For now, we log for Claude to review
      }
    }

    if (position) {
      // Check stop-loss
      if (token.targets?.stop && priceState.price <= token.targets.stop) {
        console.log(`🛑 Stop-loss triggered for ${token.symbol} at ${formatPrice(priceState.price)}`);

        logDecision({
          type: 'stop_loss',
          token: token.symbol,
          mint: token.mint,
          price: priceState.price,
          target: token.targets.stop,
          action: 'PENDING_EXECUTION',
        });
      }

      // Check take-profit 1
      if (token.targets?.tp1 && priceState.price >= token.targets.tp1 && position.status === 'open') {
        console.log(`💰 TP1 hit for ${token.symbol} at ${formatPrice(priceState.price)}`);

        logDecision({
          type: 'take_profit_1',
          token: token.symbol,
          mint: token.mint,
          price: priceState.price,
          target: token.targets.tp1,
          action: 'PENDING_EXECUTION',
        });
      }

      // Check take-profit 2
      if (token.targets?.tp2 && priceState.price >= token.targets.tp2) {
        console.log(`💰💰 TP2 hit for ${token.symbol} at ${formatPrice(priceState.price)}`);

        logDecision({
          type: 'take_profit_2',
          token: token.symbol,
          mint: token.mint,
          price: priceState.price,
          target: token.targets.tp2,
          action: 'PENDING_EXECUTION',
        });
      }
    }
  });

  // Handle errors
  monitor.on('error', (error) => {
    console.error('Monitor error:', error.message);
  });

  // Start monitoring
  console.log('\nStarting price monitor...');
  await monitor.start();

  // Save state periodically
  setInterval(() => {
    state.lastScan = new Date().toISOString();
    saveState(state);
  }, 10000);

  // Handle shutdown
  process.on('SIGINT', () => {
    console.log('\nShutting down...');
    monitor.stop();
    saveState(state);
    process.exit(0);
  });

  // Keep running
  console.log('\nMonitoring prices... Press Ctrl+C to stop.\n');
}

// Run if executed directly
if (import.meta.main) {
  main().catch(console.error);
}

export { main, loadWatchlist, loadState, saveState, logTrade, logDecision };
