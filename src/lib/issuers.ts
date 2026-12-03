/**
 * Issuer pages where a tokenised stock can be bought, with the restrictions each
 * issuer states. Every URL and quote below was read on the issuer's site on
 * 2 Dec 2026; links whose format we could not confirm are left out.
 */

export interface IssuerInfo {
  name: string;
  /** Issuer landing page for its tokenised stocks. */
  url: string;
  /** Per-asset page, when the issuer has one in a format we verified. */
  assetUrl?: (symbol: string) => string | null;
  /** Restrictions as the issuer states them (paraphrased closely, with the source). */
  restrictions: string;
  restrictionsSource: string;
}

const ISSUERS: { match: RegExp; info: IssuerInfo }[] = [
  {
    match: /xstock|backed/i,
    info: {
      name: "xStocks (Backed)",
      url: "https://xstocks.fi/products",
      restrictions:
        "Not available in the U.S. or to U.S. persons; xStocks also lists the United Kingdom, Canada, Australia and sanctioned jurisdictions as excluded. Geo restrictions apply.",
      restrictionsSource: "https://xstocks.fi/",
    },
  },
  {
    match: /ondo/i,
    info: {
      name: "Ondo Stocks (Ondo Global Markets)",
      url: "https://ondo.finance/global-markets",
      // Verified format: https://app.ondo.finance/assets/nvdaon (Ondo symbols end in "on").
      assetUrl: (symbol) => (/^[a-z0-9]+on$/i.test(symbol) ? `https://app.ondo.finance/assets/${symbol.toLowerCase()}` : null),
      restrictions:
        "Offered only outside the United States and only to eligible non-U.S. persons. Prohibited jurisdictions include the United States, Canada and Russia; the UK, EEA and Singapore are limited to professional or qualified investors.",
      restrictionsSource: "https://docs.ondo.finance/ondo-stocks/eligibility",
    },
  },
  {
    match: /backpack/i,
    info: {
      name: "Backpack Securities",
      url: "https://backpack.exchange/tokenized-stocks",
      restrictions:
        "Subject to eligibility and jurisdictional restrictions; available only in eligible jurisdictions.",
      restrictionsSource: "https://backpack.exchange/tokenized-stocks",
    },
  },
  {
    match: /securitize/i,
    info: {
      name: "Securitize",
      url: "https://securitize.io/",
      restrictions: "We could not confirm Securitize's eligibility rules; check the issuer's terms before buying.",
      restrictionsSource: "https://securitize.io/",
    },
  },
];

export function issuerInfo(issuer: string | null | undefined): IssuerInfo | null {
  if (!issuer) return null;
  return ISSUERS.find((i) => i.match.test(issuer))?.info ?? null;
}
