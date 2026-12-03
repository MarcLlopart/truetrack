export type AssetKind = "stock" | "etf";

/** A tokenised stock or ETF that trades on Solana, priced by Coingecko. */
export interface TokenizedAsset {
  /** Coingecko coin id. */
  id: string;
  symbol: string;
  name: string;
  /**
   * Coingecko RWA id of the underlying stock or ETF (e.g. "tesla"). Tokens from
   * different issuers of the same stock share it. Null when the token is not
   * linked to an RWA in Coingecko's data.
   */
  rwaId: string | null;
  /** Token issuer (e.g. "xStocks", "Ondo Finance"); null when it can't be told. */
  issuer: string | null;
  /** Coingecko issuer id (e.g. "xstocks-ecosystem"); null when not known. */
  issuerId: string | null;
  /**
   * Yahoo Finance ticker of the underlying, used for the real price. Null for
   * private companies and assets with no known public listing.
   */
  ticker: string | null;
  /** True for private companies (e.g. pre-IPO tokens): there is no public market price. */
  privateCompany: boolean;
  /**
   * Token price divided by Coingecko's price for its RWA (the market-wide
   * price of one share across issuers). About 1 for a token that represents
   * one share; null when either price is missing.
   */
  basisRatio: number | null;
  /**
   * True when `basisRatio` is outside 2/3–1.5: the token's price is on a
   * different basis from one share (e.g. Ondo's NFLXon trades at 10x after
   * Netflix's 10-for-1 split). Show "price basis differs", never a gap.
   */
  basisDiffers: boolean;
  kind: AssetKind;
  /** SPL token mint address on Solana. */
  mint: string;
  image: string | null;
  /** USD price. */
  price: number | null;
  /** 24h price change, in percent. */
  change24h: number | null;
  /** 24h trading volume, in USD. */
  volume24h: number | null;
  /** Market cap, in USD. */
  marketCap: number | null;
  /** When Coingecko last updated this coin (ISO 8601). */
  lastUpdated: string | null;
}

export interface AssetsResponse {
  assets: TokenizedAsset[];
  counts: { stock: number; etf: number };
  source: "coingecko";
  attribution: string;
  fetchedAt: string;
}
