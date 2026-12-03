import type { Metadata } from "next";

import { ConnectWallet } from "@/components/wallet/ConnectWallet";
import { DepositPanel } from "@/components/wallet/DepositPanel";
import { Holdings } from "@/components/wallet/Holdings";

export const metadata: Metadata = {
  title: "Your wallet",
  description: "Tokenised stocks and ETFs in your Solana wallet, priced by CoinGecko.",
};

export default function WalletPage() {
  return (
    <div className="stack">
      <div>
        <h1>Your wallet</h1>
        <p>Your tokenised stocks and ETFs on Solana, priced live. Read-only: nothing moves without your signature.</p>
      </div>
      <div className="card card-pad">
        <ConnectWallet />
      </div>
      <Holdings />
      <DepositPanel />
    </div>
  );
}
