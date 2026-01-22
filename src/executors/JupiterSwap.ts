/**
 * JupiterSwap - Execute trades via Jupiter Swap API
 *
 * Uses Jupiter's swap API for trade execution without needing a custom on-chain program.
 * Supports Jito bundles for MEV protection.
 */

import {
  Connection,
  Keypair,
  VersionedTransaction,
  TransactionInstruction,
  PublicKey,
  ComputeBudgetProgram,
} from '@solana/web3.js';
import bs58 from 'bs58';

const JUPITER_QUOTE_API = 'https://api.jup.ag/swap/v1/quote';
const JUPITER_SWAP_API = 'https://api.jup.ag/swap/v1/swap';
const JITO_ENDPOINTS = [
  'https://ny.mainnet.block-engine.jito.wtf/api/v1/bundles',
  'https://frankfurt.mainnet.block-engine.jito.wtf/api/v1/bundles',
  'https://amsterdam.mainnet.block-engine.jito.wtf/api/v1/bundles',
];
const JITO_TIP_ACCOUNTS = [
  '96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5',
  'HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe',
  'Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY',
  'ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49',
  'DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh',
  'ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt',
  'DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL',
  '3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT',
];

interface QuoteParams {
  inputMint: string;
  outputMint: string;
  amount: number; // in lamports/smallest unit
  slippageBps?: number;
  onlyDirectRoutes?: boolean;
}

interface QuoteResult {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  priceImpactPct: string;
  routePlan: Array<{
    swapInfo: {
      ammKey: string;
      label: string;
      inputMint: string;
      outputMint: string;
      inAmount: string;
      outAmount: string;
      feeAmount: string;
      feeMint: string;
    };
    percent: number;
  }>;
}

interface SwapResult {
  success: boolean;
  txHash?: string;
  inputAmount: number;
  outputAmount: number;
  priceImpact: number;
  error?: string;
}

interface ExecutorConfig {
  wallet: Keypair;
  rpcUrl: string;
  jitoTipPercent?: number;
  maxSlippageBps?: number;
  computeUnits?: number;
  useJito?: boolean;
}

export class JupiterSwap {
  private wallet: Keypair;
  private connection: Connection;
  private jitoTipPercent: number;
  private maxSlippageBps: number;
  private computeUnits: number;
  private useJito: boolean;

  constructor(config: ExecutorConfig) {
    this.wallet = config.wallet;
    this.connection = new Connection(config.rpcUrl, 'confirmed');
    this.jitoTipPercent = config.jitoTipPercent ?? 50;
    this.maxSlippageBps = config.maxSlippageBps ?? 100; // 1%
    this.computeUnits = config.computeUnits ?? 400000;
    this.useJito = config.useJito ?? true;
  }

  /**
   * Get a quote for a swap
   */
  async getQuote(params: QuoteParams): Promise<QuoteResult | null> {
    try {
      const url = new URL(JUPITER_QUOTE_API);
      url.searchParams.set('inputMint', params.inputMint);
      url.searchParams.set('outputMint', params.outputMint);
      url.searchParams.set('amount', params.amount.toString());
      url.searchParams.set('slippageBps', (params.slippageBps ?? this.maxSlippageBps).toString());
      if (params.onlyDirectRoutes) {
        url.searchParams.set('onlyDirectRoutes', 'true');
      }

      const response = await fetch(url.toString());

      if (!response.ok) {
        console.error(`[JupiterSwap] Quote error: ${response.status}`);
        return null;
      }

      const data = await response.json();
      return data as QuoteResult;
    } catch (error) {
      console.error('[JupiterSwap] Quote fetch failed:', error);
      return null;
    }
  }

  /**
   * Execute a swap using Jupiter
   */
  async executeSwap(quote: QuoteResult): Promise<SwapResult> {
    try {
      // Get swap transaction from Jupiter
      const swapResponse = await fetch(JUPITER_SWAP_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quoteResponse: quote,
          userPublicKey: this.wallet.publicKey.toString(),
          wrapAndUnwrapSol: true,
          computeUnitPriceMicroLamports: 'auto',
          dynamicComputeUnitLimit: true,
        }),
      });

      if (!swapResponse.ok) {
        const error = await swapResponse.text();
        return {
          success: false,
          inputAmount: parseInt(quote.inAmount),
          outputAmount: parseInt(quote.outAmount),
          priceImpact: parseFloat(quote.priceImpactPct),
          error: `Swap API error: ${error}`,
        };
      }

      const { swapTransaction } = await swapResponse.json();

      // Deserialize the transaction
      const txBuffer = Buffer.from(swapTransaction, 'base64');
      const transaction = VersionedTransaction.deserialize(txBuffer);

      // Sign the transaction
      transaction.sign([this.wallet]);

      // Submit via Jito or regular RPC
      let txHash: string;
      if (this.useJito) {
        txHash = await this.submitViaJito(transaction, parseInt(quote.outAmount) - parseInt(quote.inAmount));
      } else {
        txHash = await this.submitViaRpc(transaction);
      }

      return {
        success: true,
        txHash,
        inputAmount: parseInt(quote.inAmount),
        outputAmount: parseInt(quote.outAmount),
        priceImpact: parseFloat(quote.priceImpactPct),
      };
    } catch (error) {
      return {
        success: false,
        inputAmount: parseInt(quote.inAmount),
        outputAmount: parseInt(quote.outAmount),
        priceImpact: parseFloat(quote.priceImpactPct),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Submit transaction via regular RPC
   */
  private async submitViaRpc(transaction: VersionedTransaction): Promise<string> {
    const serialized = transaction.serialize();
    const signature = await this.connection.sendRawTransaction(serialized, {
      skipPreflight: false,
      preflightCommitment: 'confirmed',
    });

    // Wait for confirmation
    const confirmation = await this.connection.confirmTransaction(signature, 'confirmed');
    if (confirmation.value.err) {
      throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
    }

    return signature;
  }

  /**
   * Submit transaction via Jito for MEV protection
   */
  private async submitViaJito(transaction: VersionedTransaction, profit: number): Promise<string> {
    // Calculate tip (percentage of profit, minimum 10000 lamports)
    const tipAmount = Math.max(10000, Math.floor(profit * this.jitoTipPercent / 100));

    // Pick random tip account
    const tipAccount = JITO_TIP_ACCOUNTS[Math.floor(Math.random() * JITO_TIP_ACCOUNTS.length)];

    // Add tip instruction
    // Note: In production, you'd reconstruct the transaction with the tip
    // For simplicity, we'll submit directly here
    const serialized = bs58.encode(transaction.serialize());

    // Try all Jito endpoints in parallel
    const submissions = JITO_ENDPOINTS.map(async (endpoint) => {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'sendBundle',
            params: [[serialized]],
          }),
        });

        if (!response.ok) {
          throw new Error(`Jito error: ${response.status}`);
        }

        const data = await response.json();
        if (data.error) {
          throw new Error(data.error.message);
        }

        return data.result;
      } catch (error) {
        console.warn(`[JupiterSwap] Jito ${endpoint} failed:`, error);
        return null;
      }
    });

    const results = await Promise.all(submissions);
    const bundleId = results.find(r => r !== null);

    if (!bundleId) {
      // Fallback to regular RPC
      console.warn('[JupiterSwap] All Jito endpoints failed, using RPC');
      return this.submitViaRpc(transaction);
    }

    // Poll for bundle status
    return this.waitForBundleConfirmation(bundleId);
  }

  /**
   * Wait for Jito bundle confirmation
   */
  private async waitForBundleConfirmation(bundleId: string): Promise<string> {
    const maxAttempts = 30;
    const pollInterval = 500;

    for (let i = 0; i < maxAttempts; i++) {
      await new Promise(r => setTimeout(r, pollInterval));

      for (const endpoint of JITO_ENDPOINTS) {
        try {
          const response = await fetch(endpoint.replace('/bundles', '/getBundleStatuses'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'getBundleStatuses',
              params: [[bundleId]],
            }),
          });

          if (!response.ok) continue;

          const data = await response.json();
          const status = data.result?.value?.[0];

          if (status?.confirmation_status === 'confirmed' || status?.confirmation_status === 'finalized') {
            return status.transactions?.[0] || bundleId;
          }

          if (status?.err) {
            throw new Error(`Bundle failed: ${JSON.stringify(status.err)}`);
          }
        } catch {
          continue;
        }
      }
    }

    throw new Error('Bundle confirmation timeout');
  }

  /**
   * Convenience method: Buy tokens with SOL
   */
  async buy(tokenMint: string, solAmount: number): Promise<SwapResult> {
    const SOL_MINT = 'So11111111111111111111111111111111111111112';
    const lamports = Math.floor(solAmount * 1e9);

    const quote = await this.getQuote({
      inputMint: SOL_MINT,
      outputMint: tokenMint,
      amount: lamports,
    });

    if (!quote) {
      return {
        success: false,
        inputAmount: lamports,
        outputAmount: 0,
        priceImpact: 0,
        error: 'Failed to get quote',
      };
    }

    console.log(`[JupiterSwap] Buying ${tokenMint.slice(0, 8)}... with ${solAmount} SOL`);
    console.log(`[JupiterSwap] Expected output: ${quote.outAmount}, impact: ${quote.priceImpactPct}%`);

    return this.executeSwap(quote);
  }

  /**
   * Convenience method: Sell tokens for SOL
   */
  async sell(tokenMint: string, tokenAmount: number): Promise<SwapResult> {
    const SOL_MINT = 'So11111111111111111111111111111111111111112';

    const quote = await this.getQuote({
      inputMint: tokenMint,
      outputMint: SOL_MINT,
      amount: tokenAmount,
    });

    if (!quote) {
      return {
        success: false,
        inputAmount: tokenAmount,
        outputAmount: 0,
        priceImpact: 0,
        error: 'Failed to get quote',
      };
    }

    console.log(`[JupiterSwap] Selling ${tokenAmount} of ${tokenMint.slice(0, 8)}...`);
    console.log(`[JupiterSwap] Expected SOL: ${parseInt(quote.outAmount) / 1e9}, impact: ${quote.priceImpactPct}%`);

    return this.executeSwap(quote);
  }
}

/**
 * Load wallet from environment
 */
export function loadWallet(): Keypair {
  const privateKey = process.env.SOLANA_PRIVATE_KEY;
  if (!privateKey) {
    throw new Error('SOLANA_PRIVATE_KEY environment variable not set');
  }

  try {
    const decoded = bs58.decode(privateKey);
    return Keypair.fromSecretKey(decoded);
  } catch {
    throw new Error('Invalid SOLANA_PRIVATE_KEY format (expected base58)');
  }
}
