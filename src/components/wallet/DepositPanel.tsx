"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

import { solscanAccountUrl, solscanTxUrl, USDC_MINT } from "@/lib/addresses";

import { num, shortAddress } from "../format";
import { buildTransfer, type TransferAsset } from "./transfer";
import { useWallet } from "./wallet-context";

/**
 * Funding the connected wallet (above all the Privy wallet an email/Google
 * sign-in creates, which starts empty). Three ways in, crypto first:
 * 1. send USDC/SOL on Solana to the address (QR + copy);
 * 2. transfer from another wallet the user connects here (they sign it);
 * 3. Privy's funding modal (card, bank, exchange or other chains), if enabled.
 * Balances refresh every 10 s while the page is visible. Nothing moves without
 * the user's own signature in their wallet.
 */

const POLL_MS = 10_000;
/** SOL to keep for fees and for opening token accounts (each ~0.002 SOL). */
const SOL_FOR_FEES = "0.02";

interface Balances {
  sol: number;
  usdc: number;
}

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (!res.ok || body.error || body.result === undefined) throw new Error(body.error?.message ?? `RPC ${res.status}`);
  return body.result;
}

async function readBalances(owner: string): Promise<Balances> {
  const [sol, tokens] = await Promise.all([
    rpcCall<{ value: number }>("getBalance", [owner, { commitment: "confirmed" }]),
    rpcCall<{ value: { account: { data: { parsed: { info: { tokenAmount: { uiAmountString: string } } } } } }[] }>(
      "getTokenAccountsByOwner",
      [owner, { mint: USDC_MINT }, { encoding: "jsonParsed", commitment: "confirmed" }],
    ),
  ]);
  const usdc = tokens.value.reduce((s, a) => s + Number(a.account.data.parsed.info.tokenAmount.uiAmountString || 0), 0);
  return { sol: sol.value / 1e9, usdc };
}

/** Live SOL and USDC balance of `owner`, plus what arrived since the card opened. */
function useBalances(owner: string) {
  const [balances, setBalances] = useState<Balances | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Balance when the card opened (the card remounts per address), to show what arrived since.
  const [base, setBase] = useState<Balances | null>(null);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const b = await readBalances(owner);
        if (stop) return;
        setBase((prev) => prev ?? b);
        setBalances(b);
        setError(null);
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : "Could not read balances.");
      }
    };
    void tick();
    const t = setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [owner]);

  const arrived = balances && base ? { sol: balances.sol - base.sol, usdc: balances.usdc - base.usdc } : null;
  return { balances, arrived, error };
}

function AddressQr({ value }: { value: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    // A plain Solana address (not a payment link): every wallet's "send" scanner reads it.
    QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0d0f12", light: "#ffffff" } })
      .then((s) => live && setSvg(s))
      .catch(() => live && setSvg(null));
    return () => {
      live = false;
    };
  }, [value]);
  if (!svg) return <div style={{ width: 180, height: 180, background: "var(--surface2)", borderRadius: 12 }} aria-hidden />;
  return (
    <div
      role="img"
      aria-label={`QR code of the Solana address ${value}`}
      style={{ width: 180, height: 180, background: "#fff", borderRadius: 12, padding: 8, flex: "none", border: "1px solid var(--line)" }}
      // Generated locally by the qrcode library from the address only.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function DepositPanel() {
  const wallet = useWallet();
  const to = wallet.address;
  if (!to) return null;
  return <DepositBody key={to} to={to} />;
}

function DepositBody({ to }: { to: string }) {
  const wallet = useWallet();
  const { balances, arrived, error } = useBalances(to);
  const [copied, setCopied] = useState(false);

  return (
    <section id="deposit" className="card card-pad" style={{ scrollMarginTop: 80 }}>
      <h2>Deposit</h2>
      <p className="small ink2">
        Add funds to {wallet.embedded ? "your Privy wallet" : `your ${wallet.walletName ?? "wallet"}`} to buy tokenised
        stocks. You need USDC to buy, and a little SOL for network fees.
      </p>

      <div className="stat-grid">
        <div className="stat">
          <div className="l">USDC</div>
          <div className="v">{balances ? num(balances.usdc, 2) : "…"}</div>
          {arrived && arrived.usdc > 0.000001 ? <div className="h" style={{ color: "var(--up)" }}>+{num(arrived.usdc, 2)} arrived</div> : null}
        </div>
        <div className="stat">
          <div className="l">SOL (for fees)</div>
          <div className="v">{balances ? num(balances.sol, 4) : "…"}</div>
          {arrived && arrived.sol > 0.0000001 ? <div className="h" style={{ color: "var(--up)" }}>+{num(arrived.sol, 4)} arrived</div> : null}
        </div>
      </div>
      <p className="small muted" aria-live="polite">
        {error ? `Balance check failed: ${error}. Retrying…` : "Balances refresh every 10 seconds, read from Solana mainnet."}
      </p>

      <h3 className="h3" style={{ marginTop: 16 }}>
        1. Send to this address
      </h3>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
        <AddressQr value={to} />
        <div style={{ minWidth: 0, flex: "1 1 240px" }}>
          <div className="small ink2">Your Solana address</div>
          <div className="mono" style={{ wordBreak: "break-all", fontSize: 14, lineHeight: 1.5, margin: "4px 0 8px" }}>
            {to}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(to);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              } catch {
                /* the address is shown in full above */
              }
            }}
          >
            {copied ? "Copied ✓" : "Copy address"}
          </button>
          <a className="btn btn-ghost btn-sm" href={solscanAccountUrl(to)} target="_blank" rel="noopener noreferrer">
            View on Solscan
          </a>
          </div>
          <ul className="small" style={{ margin: "10px 0 0", paddingLeft: 18 }}>
            <li>
              <b>USDC on Solana</b> (mint <span className="num">{shortAddress(USDC_MINT)}</span>), to buy.
            </li>
            <li>
              <b>About {SOL_FOR_FEES} SOL</b>, for fees and for opening an account for each new token you buy.
            </li>
          </ul>
        </div>
      </div>
      <p className="warnbox" style={{ marginTop: 12 }}>
        <b>Solana network only.</b> When sending from an exchange or another wallet, choose the <b>Solana</b> network (SPL
        USDC). USDC or other tokens sent on Ethereum, Base, Arbitrum, BNB Chain or any other network to this address can be
        lost.
      </p>

      <TransferFromWallet to={to} />

      {wallet.fundWithPrivy ? <PrivyFunding to={to} /> : null}
    </section>
  );
}

function TransferFromWallet({ to }: { to: string }) {
  const wallet = useWallet();
  const sources = wallet.wallets.filter((w) => w.address !== to);
  const [from, setFrom] = useState<string>("");
  const [asset, setAsset] = useState<TransferAsset>("USDC");
  const [amount, setAmount] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" | "done" | "error"; text?: string; sig?: string }>({ kind: "idle" });
  const source = sources.find((w) => w.address === from) ?? sources[0] ?? null;

  return (
    <div style={{ marginTop: 18 }}>
      <h3 className="h3">2. Transfer from another wallet</h3>
      {sources.length === 0 ? (
        <>
          <p className="small ink2">
            Connect Phantom, Solflare or another Solana wallet (or scan a QR with your phone) and send from it. You review
            and sign the transfer in that wallet.
          </p>
          <button type="button" className="btn btn-secondary" onClick={wallet.connectExternal}>
            Connect a wallet to send from
          </button>
        </>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!source) return;
            const value = Number(amount);
            setState({ kind: "busy", text: "Waiting for your signature…" });
            try {
              const tx = await buildTransfer({ from: source.address, to, asset, amount: value });
              const sig = await wallet.signAndSendWith(source.address, tx);
              setState({ kind: "done", text: `Sent ${value} ${asset}. It shows in the balance above within a few seconds.`, sig });
              setAmount("");
            } catch (err) {
              setState({ kind: "error", text: err instanceof Error ? err.message : "The transfer was not sent." });
            }
          }}
          style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}
        >
          <label className="field">
            <span>From</span>
            <select value={source?.address ?? ""} onChange={(e) => setFrom(e.target.value)}>
              {sources.map((w) => (
                <option key={w.address} value={w.address}>
                  {w.name} · {shortAddress(w.address)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Token</span>
            <select value={asset} onChange={(e) => setAsset(e.target.value as TransferAsset)}>
              <option value="USDC">USDC</option>
              <option value="SOL">SOL</option>
            </select>
          </label>
          <label className="field" style={{ maxWidth: 160 }}>
            <span>Amount</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={asset === "USDC" ? "e.g. 50" : `e.g. ${SOL_FOR_FEES}`}
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={state.kind === "busy" || !(Number(amount) > 0)}>
            Review &amp; send
          </button>
        </form>
      )}
      {state.kind !== "idle" ? (
        <p role={state.kind === "error" ? "alert" : "status"} className="small" style={{ marginTop: 8 }}>
          {state.text}{" "}
          {state.sig ? (
            <a href={solscanTxUrl(state.sig)} target="_blank" rel="noopener noreferrer">
              View transaction
            </a>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

function PrivyFunding({ to }: { to: string }) {
  const wallet = useWallet();
  const [note, setNote] = useState<string | null>(null);
  return (
    <div style={{ marginTop: 18 }}>
      <h3 className="h3">3. Card, bank or exchange</h3>
      <p className="small ink2">
        Privy&apos;s funding flow: buy USDC with a card or bank transfer, or send crypto from an exchange or another chain,
        delivered as USDC on Solana to this wallet. Availability depends on your country and the provider.
      </p>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={async () => {
          setNote(null);
          try {
            await wallet.fundWithPrivy?.(to);
            setNote("Done. Funds can take a few minutes to arrive; the balance above updates on its own.");
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (/exit|closed|cancel/i.test(msg)) return;
            setNote(
              /not.?enabled|DEPOSIT_ADDRESSES_NOT_ENABLED|funding/i.test(msg)
                ? "Card and exchange funding isn't switched on for this app yet. Use options 1 or 2 above."
                : `Funding didn't start: ${msg}`,
            );
          }
        }}
      >
        Add funds with card or exchange
      </button>
      {note ? (
        <p className="small" role="status" style={{ marginTop: 8 }}>
          {note}
        </p>
      ) : null}
    </div>
  );
}
