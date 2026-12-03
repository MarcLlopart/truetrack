import type { Metadata } from "next";

import { Simulator } from "@/components/simulator/Simulator";

export const metadata: Metadata = {
  title: "Portfolio simulator",
  description: "Monte Carlo simulation of a portfolio of tokenised stocks and ETFs, from real CoinGecko prices.",
};

export default function SimulatePage() {
  return (
    <div>
      <h1>Portfolio simulator</h1>
      <p>
        Pick tokenised stocks and ETFs on Solana, simulate a range of outcomes from their real price history, then
        build the portfolio with swaps you sign in your own wallet.
      </p>
      <Simulator />
    </div>
  );
}
