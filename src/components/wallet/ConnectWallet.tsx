"use client";

import { useState } from "react";

import { shortAddress } from "../format";
import { useWallet } from "./wallet-context";

/** Sign-in / wallet button. The picker itself is Privy's modal. */
export function ConnectWallet() {
  const wallet = useWallet();
  const [busy, setBusy] = useState(false);

  if (!wallet.configured) {
    return (
      <p className="warnbox">
        Wallet connection isn&apos;t set up on this deployment yet (NEXT_PUBLIC_PRIVY_APP_ID is missing).
      </p>
    );
  }

  if (!wallet.ready) return <p className="small ink2">Loading wallet…</p>;

  if (wallet.address) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span className="badge good" title={wallet.address}>
          ● {wallet.walletName ?? "Wallet"}: {shortAddress(wallet.address)}
        </span>
        {wallet.account ? <span className="small ink2">Signed in as {wallet.account}</span> : null}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await wallet.disconnect();
            } finally {
              setBusy(false);
            }
          }}
        >
          Disconnect
        </button>
      </div>
    );
  }

  return (
    <div>
      <button type="button" className="btn btn-primary" onClick={wallet.connect}>
        Connect wallet
      </button>
      <p className="small ink2" style={{ marginTop: 8 }}>
        Phantom, Solflare, Backpack and other Solana wallets, or sign in with email to get a wallet. Read-only until
        you sign.
      </p>
    </div>
  );
}
