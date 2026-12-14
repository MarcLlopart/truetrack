import type { Metadata } from "next";

import { Simulator } from "@/components/simulator/Simulator";

export const metadata: Metadata = {
  title: "Portfolio simulator",
  description: "Compare possible outcomes for portfolios of tokenised stocks and ETFs using historical prices.",
};

export default function SimulatePage() {
  return (
    <div>
      <h1>Portfolio simulator</h1>
      <p>
        See how a portfolio of tokenised stocks and ETFs might perform based on past prices. You can try it without connecting a wallet.
      </p>
      <Simulator />
    </div>
  );
}
