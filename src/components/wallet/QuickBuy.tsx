"use client";

import { SwapPlan, type SwapAsset } from "../simulator/SwapPlan";
import { ConnectWallet } from "./ConnectWallet";
import { useWallet } from "./wallet-context";

/**
 * Buy one token with USDC from the user's own wallet, on the asset page.
 * Not connected: "Connect wallet" opens Privy in place; once connected the
 * swap form appears right here, so the user carries on where they were.
 */
export function QuickBuy({ asset }: { asset: SwapAsset }) {
  const { address } = useWallet();
  if (!address) {
    return (
      <div>
        <h3 style={{ marginBottom: 8 }}>Buy {asset.symbol} with your Solana wallet</h3>
        <ConnectWallet />
      </div>
    );
  }
  return <SwapPlan address={address} items={[{ asset, weight: 1 }]} single />;
}
