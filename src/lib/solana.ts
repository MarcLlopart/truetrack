import "server-only";

import { cached } from "@/lib/cache";

/**
 * Server-only Solana JSON-RPC client. The endpoint comes from SOLANA_RPC_URL,
 * which may contain a provider key, so it never reaches the browser. Without it
 * we fall back to the public mainnet endpoint, which is rate-limited.
 */

export const PUBLIC_MAINNET_RPC = "https://api.mainnet-beta.solana.com";

export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export function rpcUrl(): string {
  return process.env.SOLANA_RPC_URL?.trim() || PUBLIC_MAINNET_RPC;
}

/** Whether a custom RPC is configured (for display; never expose the URL itself). */
export function usingCustomRpc(): boolean {
  return Boolean(process.env.SOLANA_RPC_URL?.trim());
}

export class SolanaRpcError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "SolanaRpcError";
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(rpcUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
    });
    const body = res.ok ? ((await res.json()) as { result?: T; error?: { code: number; message: string } }) : null;
    const rateLimited = res.status === 429 || body?.error?.code === 429;
    if (body && !body.error) return body.result as T;
    if (rateLimited && attempt < 3) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    // Don't include the RPC URL in the message: it may carry a key.
    const detail = body?.error ? `${body.error.code} ${body.error.message}` : `HTTP ${res.status}`;
    throw new SolanaRpcError(`Solana RPC ${method} failed: ${detail}`, rateLimited ? 429 : res.status);
  }
}

interface ParsedTokenAccount {
  account: {
    data: {
      parsed: {
        info: {
          mint: string;
          tokenAmount: { amount: string; decimals: number; uiAmountString?: string };
        };
      };
    };
  };
}

export interface TokenBalance {
  mint: string;
  /** Raw amount in base units, summed over the owner's accounts for this mint. */
  rawAmount: string;
  decimals: number;
  /**
   * Amount as the token's UI shows it. For Token-2022 mints with a scaled UI amount
   * (xStocks use this for corporate actions) the RPC already applies the multiplier.
   */
  uiAmount: number;
  program: "token" | "token-2022";
}

/** All non-zero SPL token balances (Token and Token-2022 programs) for a wallet. */
export async function getWalletTokenBalances(owner: string): Promise<TokenBalance[]> {
  const programs = [
    [TOKEN_PROGRAM_ID, "token"],
    [TOKEN_2022_PROGRAM_ID, "token-2022"],
  ] as const;
  const byMint = new Map<string, TokenBalance>();
  for (const [programId, program] of programs) {
    const result = await rpc<{ value: ParsedTokenAccount[] }>("getTokenAccountsByOwner", [
      owner,
      { programId },
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
    for (const { account } of result.value) {
      const { mint, tokenAmount } = account.data.parsed.info;
      if (tokenAmount.amount === "0") continue;
      const ui = Number(tokenAmount.uiAmountString ?? Number(tokenAmount.amount) / 10 ** tokenAmount.decimals);
      const prev = byMint.get(mint);
      if (prev) {
        prev.rawAmount = (BigInt(prev.rawAmount) + BigInt(tokenAmount.amount)).toString();
        prev.uiAmount += ui;
      } else {
        byMint.set(mint, { mint, rawAmount: tokenAmount.amount, decimals: tokenAmount.decimals, uiAmount: ui, program });
      }
    }
  }
  return [...byMint.values()];
}

/** SOL balance in SOL. */
export async function getSolBalance(owner: string): Promise<number> {
  const result = await rpc<{ value: number }>("getBalance", [owner, { commitment: "confirmed" }]);
  return result.value / 1e9;
}

/** Decimals of a mint. Cached: decimals never change. */
async function getMintDecimalsUncached(mint: string): Promise<number> {
  const result = await rpc<{ value: { decimals: number } }>("getTokenSupply", [mint]);
  return result.value.decimals;
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
export const getMintDecimals = cached(getMintDecimalsUncached, "getMintDecimals", 86400);
