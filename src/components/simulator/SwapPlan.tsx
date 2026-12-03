"use client";

import { useEffect, useState } from "react";

import { solscanTxUrl, USDC_DECIMALS, USDC_MINT } from "@/lib/addresses";
import type { SwapExecuteResponse, SwapOrderResponse, WalletHoldingsResponse } from "@/lib/api-types";
import type { TokenizedAsset } from "@/lib/types";

import { base64ToBytes, bytesToBase64, getJson, num, usd } from "../format";
import { useWallet } from "../wallet/wallet-context";
import { TokenLogo } from "../ui/TokenLogo";

/** Jupiter transactions carry a recent blockhash; don't ask for a signature on stale quotes. */
const QUOTE_MAX_AGE_MS = 40_000;
const MIN_LEG_USDC = 1;

type LegState =
  | { kind: "idle" }
  | { kind: "quoting" }
  | { kind: "quoted"; order: SwapOrderResponse; at: number }
  | { kind: "signing"; order: SwapOrderResponse }
  | { kind: "sending"; order: SwapOrderResponse }
  | { kind: "done"; signature: string; result: SwapExecuteResponse }
  | { kind: "failed"; message: string };

interface Leg {
  asset: SwapAsset;
  usdc: number;
}

/**
 * Turns target weights into USDC → token swaps via Jupiter. Each swap is quoted,
 * shown for review, and only sent after the user signs it in their wallet.
 */
/** The token fields a swap plan needs. */
export type SwapAsset = Pick<TokenizedAsset, "mint" | "name" | "symbol" | "image" | "ticker">;

export function SwapPlan({
  address,
  items,
  single = false,
}: {
  address: string;
  items: { asset: SwapAsset; weight: number }[];
  /** One token (asset page): copy reads "buy X" rather than "build this portfolio". */
  single?: boolean;
}) {
  const { signTransaction } = useWallet();
  const [budget, setBudget] = useState(single ? 25 : 100);
  const [legs, setLegs] = useState<Record<string, LegState>>({});
  const [usdcBalance, setUsdcBalance] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    getJson<WalletHoldingsResponse>(`/api/wallet/holdings?owner=${address}`, { signal: ctrl.signal })
      .then((d) => setUsdcBalance(d.usdc))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [address]);

  const totalWeight = items.reduce((s, i) => s + i.weight, 0);
  const plan: Leg[] = items
    .filter((i) => i.weight > 0)
    .map((i) => ({ asset: i.asset, usdc: Math.floor((budget * i.weight * 100) / totalWeight) / 100 }));

  const setLeg = (mint: string, state: LegState) => setLegs((prev) => ({ ...prev, [mint]: state }));

  const quote = async (leg: Leg) => {
    setLeg(leg.asset.mint, { kind: "quoting" });
    try {
      const amount = Math.round(leg.usdc * 10 ** USDC_DECIMALS).toString();
      const q = new URLSearchParams({ inputMint: USDC_MINT, outputMint: leg.asset.mint, amount, taker: address });
      const order = await getJson<SwapOrderResponse>(`/api/swap/order?${q}`);
      if (!order.transaction) {
        setLeg(leg.asset.mint, {
          kind: "failed",
          message: order.errorMessage ?? "Jupiter returned a price but no transaction (check your USDC and SOL balance).",
        });
        return;
      }
      setLeg(leg.asset.mint, { kind: "quoted", order, at: Date.now() });
    } catch (e) {
      setLeg(leg.asset.mint, { kind: "failed", message: e instanceof Error ? e.message : "Quote failed." });
    }
  };

  const quoteAll = async () => {
    for (const leg of plan) if (leg.usdc >= MIN_LEG_USDC) await quote(leg);
  };

  const signAndSend = async (leg: Leg, order: SwapOrderResponse) => {
    if (!order.transaction) return;
    setLeg(leg.asset.mint, { kind: "signing", order });
    let signed: Uint8Array;
    try {
      // The wallet shows the transaction and asks the user to approve it.
      signed = await signTransaction(base64ToBytes(order.transaction));
    } catch (e) {
      setLeg(leg.asset.mint, { kind: "failed", message: e instanceof Error ? `Not signed: ${e.message}` : "Not signed." });
      return;
    }
    setLeg(leg.asset.mint, { kind: "sending", order });
    try {
      const result = await getJson<SwapExecuteResponse>("/api/swap/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signedTransaction: bytesToBase64(signed), requestId: order.requestId }),
      });
      if (result.status === "Success" && result.signature) {
        setLeg(leg.asset.mint, { kind: "done", signature: result.signature, result });
      } else {
        setLeg(leg.asset.mint, {
          kind: "failed",
          message: `Swap did not land (code ${result.code}${result.error ? `: ${result.error}` : ""}).`,
        });
      }
    } catch (e) {
      setLeg(leg.asset.mint, { kind: "failed", message: e instanceof Error ? e.message : "Send failed." });
    }
  };

  return (
    <section>
      <h3>{single ? `Buy ${items[0]?.asset.symbol ?? "this token"} with USDC` : "Build this portfolio onchain"}</h3>
      <p>
        {single ? "Swaps USDC for this token" : "Swaps USDC into each token with the weights above"}, using
        Jupiter&apos;s routing. You review {single ? "the swap" : "every swap"} and sign it in your wallet; nothing is
        sent without your signature. Check the issuer restrictions under &quot;Where to buy&quot; first: several
        issuers exclude U.S. persons and other jurisdictions.
      </p>
      <label className="field" style={{ maxWidth: 240, marginTop: 10 }}>
        <span>{single ? "USDC to spend" : "USDC to invest"}</span>
        <input
          type="number"
          min={MIN_LEG_USDC}
          step="1"
          value={budget}
          onChange={(e) => {
            setBudget(Math.max(0, Number(e.target.value) || 0));
            setLegs({});
          }}
        />
      </label>{" "}
      {usdcBalance != null ? <span>Wallet USDC: {num(usdcBalance, 2)}</span> : null}
      {usdcBalance != null && budget > usdcBalance ? <p role="alert">This is more USDC than the wallet holds.</p> : null}
      <p>
        <button type="button" className="btn btn-primary" onClick={quoteAll} disabled={budget <= 0 || plan.length === 0}>
          Get quotes
        </button>
      </p>
      <table>
        <thead>
          <tr>
            <th>Token</th>
            <th>Pay (USDC)</th>
            <th>Receive (quote)</th>
            <th>Value per Jupiter</th>
            <th>Price impact</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {plan.map((leg) => {
            const st = legs[leg.asset.mint] ?? { kind: "idle" };
            const order = "order" in st ? st.order : null;
            const age = st.kind === "quoted" ? now - st.at : 0;
            const stale = st.kind === "quoted" && age > QUOTE_MAX_AGE_MS;
            return (
              <tr key={leg.asset.mint}>
                <td>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <TokenLogo src={leg.asset.image} label={leg.asset.ticker ?? leg.asset.symbol} size={22} />
                    <span>
                      <b>{leg.asset.symbol}</b> <span className="muted small">{leg.asset.name}</span>
                    </span>
                  </span>
                </td>
                <td>{num(leg.usdc, 2)}</td>
                <td>{order ? `${num(Number(order.outAmount) / 10 ** order.outputDecimals)} ${leg.asset.symbol}` : "–"}</td>
                <td>{order ? usd(order.outUsdValue) : "–"}</td>
                <td>{order?.priceImpact != null ? `${order.priceImpact.toFixed(3)}%` : "–"}</td>
                <td>
                  {leg.usdc < MIN_LEG_USDC ? `Below ${MIN_LEG_USDC} USDC, skipped` : null}
                  {leg.usdc >= MIN_LEG_USDC && st.kind === "idle" ? (
                    <button type="button" onClick={() => quote(leg)}>
                      Quote
                    </button>
                  ) : null}
                  {st.kind === "quoting" ? "Quoting…" : null}
                  {st.kind === "quoted" && !stale ? (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => signAndSend(leg, st.order)}>
                      Review &amp; sign in wallet ({Math.ceil((QUOTE_MAX_AGE_MS - age) / 1000)}s)
                    </button>
                  ) : null}
                  {stale ? (
                    <button type="button" onClick={() => quote(leg)}>
                      Quote expired, refresh
                    </button>
                  ) : null}
                  {st.kind === "signing" ? "Waiting for your signature…" : null}
                  {st.kind === "sending" ? "Sending via Jupiter…" : null}
                  {st.kind === "done" ? (
                    <a href={solscanTxUrl(st.signature)} target="_blank" rel="noopener noreferrer">
                      Done, view transaction
                    </a>
                  ) : null}
                  {st.kind === "failed" ? (
                    <>
                      <span role="alert">{st.message}</span>{" "}
                      <button type="button" onClick={() => quote(leg)}>
                        Retry quote
                      </button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small">
        Quotes and transactions from the{" "}
        <a href="https://developers.jup.ag/docs/swap" target="_blank" rel="noopener noreferrer">
          Jupiter Swap API
        </a>{" "}
        (fees included in the quote). Amounts received can differ slightly from the quote. This is not investment
        advice.
      </p>
    </section>
  );
}
