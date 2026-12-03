import type { ReactNode } from "react";

/**
 * Pages that use a Solana wallet. The wallet provider and page chrome come from
 * the root layout; .plain-ui gives their plain HTML (tables, buttons, forms) the
 * Clear styling.
 */
export default function SolanaLayout({ children }: { children: ReactNode }) {
  return <div className="plain-ui">{children}</div>;
}
