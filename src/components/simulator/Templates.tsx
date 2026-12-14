"use client";

import { useEffect, useState } from "react";

import type { WalletHoldingsResponse } from "@/lib/api-types";
import type { TemplatesResult } from "@/lib/templates";
import type { TokenizedAsset } from "@/lib/types";

import { getJson } from "../format";
import { utcDateTime } from "../ui/fmt";
import { MAX_ASSETS, type Pick } from "./AssetPicker";

type TemplatesResponse = TemplatesResult & { attribution: string };

/** What was applied, shown under the choices so the rule stays visible. */
interface Applied {
  name: string;
  rule: string;
  data: string;
  window: string | null;
  builtAt: string;
  skipped: number;
}

const TAGLINES: Record<string, string> = {
  "broad-market": "Equal weights, one fund per broad index",
  "big-tech": "Magnificent Seven, by company market cap",
  "lower-volatility": "A mix designed to reduce price swings",
  "risk-parity": "Less volatile funds get more weight",
};

const when = (iso: string) => utcDateTime(iso);

/**
 * "Start from a template": rule-based starting portfolios (from /api/templates)
 * and, with a wallet connected, the wallet's own holdings. Choosing one replaces
 * the active portfolio's assets and weights; everything stays editable.
 */
export function Templates({
  assets,
  address,
  onApply,
}: {
  assets: TokenizedAsset[] | null;
  address: string | null;
  onApply: (picks: Pick[], name: string) => void;
}) {
  const [data, setData] = useState<TemplatesResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  useEffect(() => {
    getJson<TemplatesResponse>("/api/templates")
      .then(setData)
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not load templates."));
  }, []);

  const byId = new Map((assets ?? []).map((a) => [a.id, a]));

  const applyTemplate = (id: string) => {
    const t = data?.templates.find((x) => x.id === id);
    if (!t) return;
    const picks = t.holdings.flatMap((h) => {
      const asset = byId.get(h.id);
      return asset ? [{ asset, weight: h.weight }] : [];
    });
    if (picks.length === 0) return;
    const total = picks.reduce((s, p) => s + p.weight, 0);
    onApply(
      picks.map((p) => ({ ...p, weight: p.weight / total })),
      t.name,
    );
    setApplied({
      name: t.name,
      rule: t.rule,
      data: t.data,
      window: t.window ? `${t.window.start} to ${t.window.end} (${t.window.observations} daily returns)` : null,
      builtAt: data!.builtAt,
      skipped: t.holdings.length - picks.length,
    });
  };

  const mirrorWallet = async () => {
    if (!address) return;
    setWalletBusy(true);
    setWalletError(null);
    try {
      const w = await getJson<WalletHoldingsResponse>(`/api/wallet/holdings?owner=${address}`);
      const held = w.holdings
        .filter((h) => (h.valueUsd ?? 0) > 0 && byId.has(h.asset.id))
        .sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
      const top = held.slice(0, MAX_ASSETS);
      const total = top.reduce((s, h) => s + (h.valueUsd ?? 0), 0);
      if (top.length === 0 || total <= 0) {
        setWalletError("This wallet holds no listed tokenised stocks or ETFs with a CoinGecko price.");
        return;
      }
      onApply(
        top.map((h) => ({ asset: byId.get(h.asset.id)!, weight: (h.valueUsd ?? 0) / total })),
        "My wallet",
      );
      setApplied({
        name: "Mirror my wallet",
        rule: `Your wallet's tokenised stocks and ETFs, each weighted by its value (amount × CoinGecko price)${held.length > MAX_ASSETS ? `; the ${MAX_ASSETS} largest of ${held.length}` : ""}.`,
        data: "Token balances read from Solana, priced by CoinGecko.",
        window: null,
        builtAt: w.fetchedAt,
        skipped: 0,
      });
    } catch (e) {
      setWalletError(e instanceof Error ? e.message : "Could not read this wallet.");
    } finally {
      setWalletBusy(false);
    }
  };

  return (
    <div style={{ margin: "14px 0 4px" }}>
      <h3 style={{ margin: "0 0 4px" }}>Start from a template</h3>
      <p className="small ink2" style={{ margin: 0 }}>
        Choose a starting point, then adjust the assets and percentages. These examples are not investment advice.
      </p>
      <div className="preset-row" role="group" aria-label="Portfolio templates">
        {data
          ? data.templates.map((t) => (
              <button
                key={t.id}
                type="button"
                className="btn preset"
                style={{ paddingLeft: 12 }}
                disabled={!assets}
                onClick={() => applyTemplate(t.id)}
                title={t.rule}
              >
                <span className="preset-text">
                  <strong>{t.name}</strong> · <span className="ink2">{TAGLINES[t.id] ?? `${t.holdings.length} assets`}</span>
                </span>
              </button>
            ))
          : null}
        {address ? (
          <button
            type="button"
            className="btn preset"
            style={{ paddingLeft: 12 }}
            disabled={!assets || walletBusy}
            onClick={mirrorWallet}
          >
            <span className="preset-text">
              <strong>Mirror my wallet</strong> · <span className="ink2">{walletBusy ? "reading…" : "your holdings, by value"}</span>
            </span>
          </button>
        ) : null}
      </div>
      {!data && !loadError ? <p className="small ink2">Building templates from CoinGecko data…</p> : null}
      {loadError ? <p className="small ink2">Templates are unavailable right now: {loadError}</p> : null}
      {data?.unavailable.length ? (
        <p className="small ink2">
          Not available right now: {data.unavailable.map((u) => `${u.name} (${u.reason})`).join("; ")}.
        </p>
      ) : null}
      {walletError ? <p className="small" role="alert">{walletError}</p> : null}

      {applied ? (
        <div className="warnbox" style={{ marginTop: 10 }} role="status">
          <strong>Template applied: {applied.name}.</strong> Not investment advice: a starting point built by a rule,
          shown so you can see and change it.
          <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            <li>Rule: {applied.rule}</li>
            <li>
              Data: {applied.data}
              {applied.window ? ` Window: ${applied.window}.` : ""} Built {when(applied.builtAt)}.
            </li>
            {applied.skipped ? (
              <li>{applied.skipped} holding(s) left out: no live price right now. Weights rescaled to 100%.</li>
            ) : null}
          </ul>
          <p className="small" style={{ margin: "6px 0 0" }}>
            Data provided by{" "}
            <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
              CoinGecko
            </a>
            {applied.name === "Big Tech" ? "; company market caps from Yahoo Finance" : ""}.
          </p>
        </div>
      ) : null}
    </div>
  );
}
