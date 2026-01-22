/**
 * JupiterMonitor - Real-time price monitoring via Jupiter Price API
 *
 * Adapted from Horizon project for trading use case.
 * Polls Jupiter every 500ms and emits events on significant price changes.
 */

import EventEmitter from 'eventemitter3';

const JUPITER_PRICE_API = 'https://api.jup.ag/price/v2';
const POLL_INTERVAL_MS = 500;
const SIGNIFICANT_CHANGE_THRESHOLD = 0.002; // 0.2%
const RATE_LIMIT_PER_MINUTE = 120;

interface PriceData {
  id: string;
  price: string;
  type?: string;
  extraInfo?: {
    quotedPrice?: {
      buyPrice: string;
      sellPrice: string;
    };
    confidenceLevel?: string;
    lastSwappedPrice?: {
      lastJupiterSellPrice: string;
      lastJupiterBuyPrice: string;
    };
  };
}

interface PriceState {
  mint: string;
  price: number;
  previousPrice: number;
  change: number;
  changePercent: number;
  confidence: 'high' | 'medium' | 'low';
  timestamp: Date;
  volume24h?: number;
}

interface MonitorEvents {
  priceUpdate: (state: PriceState) => void;
  significantChange: (state: PriceState) => void;
  error: (error: Error) => void;
}

export class JupiterMonitor extends EventEmitter<MonitorEvents> {
  private tokens: string[];
  private pollInterval: number;
  private changeThreshold: number;
  private priceStates: Map<string, PriceState> = new Map();
  private isRunning: boolean = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private requestCount: number = 0;
  private requestResetTime: number = Date.now();

  constructor(
    tokens: string[],
    pollInterval: number = POLL_INTERVAL_MS,
    changeThreshold: number = SIGNIFICANT_CHANGE_THRESHOLD
  ) {
    super();
    this.tokens = tokens;
    this.pollInterval = pollInterval;
    this.changeThreshold = changeThreshold;
  }

  async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    console.log(`[JupiterMonitor] Starting price monitor for ${this.tokens.length} tokens`);
    console.log(`[JupiterMonitor] Poll interval: ${this.pollInterval}ms, threshold: ${this.changeThreshold * 100}%`);

    // Initial fetch
    await this.fetchPrices();

    // Start polling
    this.pollTimer = setInterval(() => this.fetchPrices(), this.pollInterval);
  }

  stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    console.log('[JupiterMonitor] Stopped');
  }

  addToken(mint: string): void {
    if (!this.tokens.includes(mint)) {
      this.tokens.push(mint);
      console.log(`[JupiterMonitor] Added token: ${mint}`);
    }
  }

  removeToken(mint: string): void {
    const index = this.tokens.indexOf(mint);
    if (index > -1) {
      this.tokens.splice(index, 1);
      this.priceStates.delete(mint);
      console.log(`[JupiterMonitor] Removed token: ${mint}`);
    }
  }

  getPrice(mint: string): PriceState | undefined {
    return this.priceStates.get(mint);
  }

  getAllPrices(): Map<string, PriceState> {
    return new Map(this.priceStates);
  }

  private async fetchPrices(): Promise<void> {
    // Rate limiting
    const now = Date.now();
    if (now - this.requestResetTime >= 60000) {
      this.requestCount = 0;
      this.requestResetTime = now;
    }

    if (this.requestCount >= RATE_LIMIT_PER_MINUTE) {
      console.warn('[JupiterMonitor] Rate limit reached, skipping fetch');
      return;
    }

    this.requestCount++;

    try {
      const ids = this.tokens.join(',');
      const response = await fetch(`${JUPITER_PRICE_API}?ids=${ids}&showExtraInfo=true`);

      if (!response.ok) {
        if (response.status === 429) {
          console.warn('[JupiterMonitor] Rate limited by Jupiter API');
          return;
        }
        throw new Error(`Jupiter API error: ${response.status}`);
      }

      const data = await response.json();

      if (!data.data) {
        console.warn('[JupiterMonitor] No price data in response');
        return;
      }

      for (const [mint, priceData] of Object.entries(data.data as Record<string, PriceData>)) {
        this.processPriceUpdate(mint, priceData);
      }
    } catch (error) {
      this.emit('error', error instanceof Error ? error : new Error(String(error)));
    }
  }

  private processPriceUpdate(mint: string, data: PriceData): void {
    const newPrice = parseFloat(data.price);
    if (isNaN(newPrice) || newPrice <= 0) return;

    const existingState = this.priceStates.get(mint);
    const previousPrice = existingState?.price || newPrice;
    const change = newPrice - previousPrice;
    const changePercent = previousPrice > 0 ? change / previousPrice : 0;

    // Determine confidence from Jupiter extraInfo
    let confidence: 'high' | 'medium' | 'low' = 'medium';
    if (data.extraInfo?.confidenceLevel) {
      confidence = data.extraInfo.confidenceLevel as 'high' | 'medium' | 'low';
    }

    const state: PriceState = {
      mint,
      price: newPrice,
      previousPrice,
      change,
      changePercent,
      confidence,
      timestamp: new Date(),
    };

    this.priceStates.set(mint, state);
    this.emit('priceUpdate', state);

    // Check for significant change
    if (Math.abs(changePercent) >= this.changeThreshold) {
      console.log(
        `[JupiterMonitor] Significant change: ${mint.slice(0, 8)}... ` +
        `${previousPrice.toFixed(8)} → ${newPrice.toFixed(8)} (${(changePercent * 100).toFixed(2)}%)`
      );
      this.emit('significantChange', state);
    }
  }
}

// Utility: Format price for display
export function formatPrice(price: number): string {
  if (price >= 1) return price.toFixed(4);
  if (price >= 0.0001) return price.toFixed(6);
  return price.toExponential(4);
}

// CLI usage
if (import.meta.main) {
  const testTokens = [
    'So11111111111111111111111111111111111111112', // SOL
  ];

  const monitor = new JupiterMonitor(testTokens, 2000, 0.001);

  monitor.on('priceUpdate', (state) => {
    console.log(`Price: ${state.mint.slice(0, 8)}... = $${formatPrice(state.price)}`);
  });

  monitor.on('significantChange', (state) => {
    console.log(`🔔 SIGNIFICANT: ${state.mint.slice(0, 8)}... changed ${(state.changePercent * 100).toFixed(2)}%`);
  });

  monitor.on('error', (error) => {
    console.error('Monitor error:', error.message);
  });

  monitor.start();

  // Stop after 30 seconds for testing
  setTimeout(() => {
    monitor.stop();
    process.exit(0);
  }, 30000);
}
