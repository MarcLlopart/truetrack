"use client";

import { useCallback, useEffect, useState } from "react";

import { looksLikeSolanaAddress, solscanAccountUrl } from "@/lib/addresses";
import type { WalletHoldingsResponse } from "@/lib/api-types";

import { TokenLogo } from "../ui/TokenLogo";
import { Change } from "../ui/truth";
import { getJson, num, shortAddress, usd } from "../format";
import { PortfolioHistory } from "./PortfolioHistory";
import { useWallet } from "./wallet-context";
import { WhereToBuy } from "../WhereToBuy";

/**
 * Tokenised stocks/ETFs held by the connected wallet (or any address typed in),
 * read onchain and priced by Coingecko.
 */
export function Holdings() {
  const wallet = useWallet();
  const [manual, setManual] = useState("");
  const [watched, setWatched] = useState<string | null>(null);
  const owner = wallet.address ?? watched;

  const [data, setData] = useState<WalletHoldingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (address: string, signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const body = await getJson<WalletHoldingsResponse>(`/api/wallet/holdings?owner=${address}`, { signal });
      setData(body);
    } catch (e) {
      if (signal?.aborted) return;
      setData(null);
      setError(e instanceof Error ? e.message : "Could not load holdings.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!owner) return;
    const ctrl = new AbortController();
    // Fetching on owner change is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(owner, ctrl.signal);
    return () => ctrl.abort();
  }, [owner, load]);

  return (
    <>
      <section className="card card-pad">
        <h2>Your tokenised stocks and ETFs</h2>
        {!wallet.address ? (
          <form
            style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginTop: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (looksLikeSolanaAddress(manual.trim())) setWatched(manual.trim());
              else setError("That doesn't look like a Solana address.");
            }}
          >
            <label className="field" style={{ flex: "1 1 260px" }}>
              <span>Or look up any wallet (read-only)</span>
              <input className="input" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Solana address" />
            </label>
            <button type="submit" className="btn btn-primary">
              Look up
            </button>
          </form>
        ) : null}

        {owner ? (
          <p>
            Wallet{" "}
            <a href={solscanAccountUrl(owner)} target="_blank" rel="noopener noreferrer" title={owner}>
              {shortAddress(owner)}
            </a>{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => load(owner)} disabled={loading}>
              {loading ? "Loading…" : "Refresh"}
            </button>
          </p>
        ) : null}
        {loading && !data ? <p>Reading token accounts onchain… (the first load can take ~30 s while Coingecko data warms up)</p> : null}
        {error ? <p role="alert">{error}</p> : null}

        {data && data.owner === owner ? (
          <>
            <div className="stat-grid">
              <div className="stat">
                <div className="l">Tokenised holdings value</div>
                <div className="v">{usd(data.totalValueUsd)}</div>
              </div>
              <div className="stat">
                <div className="l">USDC</div>
                <div className="v">{num(data.usdc, 2)}</div>
              </div>
              <div className="stat">
                <div className="l">SOL</div>
                <div className="v">{num(data.sol, 4)}</div>
                {data.otherTokenCount ? <div className="h">{data.otherTokenCount} other token(s) not tracked</div> : null}
              </div>
            </div>
            {data.holdings.length === 0 ? (
              <p>No tokenised stocks or ETFs from our Coingecko list in this wallet.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Issuer</th>
                    <th>Amount</th>
                    <th>Price</th>
                    <th>24h</th>
                    <th>Value</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.holdings.map((h) => (
                    <tr key={h.asset.mint}>
                      <td>
                        <a href={`/asset/${h.asset.id}`} style={{ color: "inherit", display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <TokenLogo src={h.asset.image} label={h.asset.ticker ?? h.asset.symbol} size={24} />
                          <b>{h.asset.name}</b> <span className="muted">{h.asset.symbol}</span>
                        </a>
                      </td>
                      <td>{h.asset.issuer ?? "–"}</td>
                      <td>{num(h.amount)}</td>
                      <td>{usd(h.asset.price)}</td>
                      <td>
                        <Change pct={h.asset.change24h} />
                      </td>
                      <td>{usd(h.valueUsd)}</td>
                      <td>
                        <WhereToBuy asset={h.asset} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="small">
              Balances read from Solana mainnet (SPL Token and Token-2022 accounts) via{" "}
              {data.rpc === "custom" ? "our RPC provider" : "the public Solana RPC"} at{" "}
              {new Date(data.fetchedAt).toLocaleTimeString()}. Prices:{" "}
              <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
                Data provided by CoinGecko
              </a>
              .
            </p>
          </>
        ) : null}
      </section>
      {owner ? <PortfolioHistory owner={owner} /> : null}
    </>
  );
}
