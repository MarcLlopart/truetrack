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
        <p>Check your holdings and recent activity on Solana. You’ll need to sign any transfer or swap in your wallet.</p>
      </div>
      <div className="card card-pad">
        <ConnectWallet />
      </div>
      <Holdings />
      <DepositPanel />
    </div>
  );
}
