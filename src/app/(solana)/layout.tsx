import type { ReactNode } from "react";

import { WalletProvider } from "@/components/wallet/WalletProvider";

/**
 * Pages that use a Solana wallet. Navigation and page chrome come from the root
 * layout; .plain-ui gives their plain HTML (tables, buttons, forms) the Clear styling.
 */
export default function SolanaLayout({ children }: { children: ReactNode }) {
  return (
    <div className="plain-ui">
      <WalletProvider>{children}</WalletProvider>
    </div>
  );
}
