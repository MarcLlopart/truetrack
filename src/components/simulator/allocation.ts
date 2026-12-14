import type { TokenizedAsset } from "@/lib/types";
import type { Pick } from "./AssetPicker";

// The editor uses hundredths of a percentage point. Give rounding leftovers
// to the largest fractions, so the numbers shown always add up to 100.00%.
const TOTAL = 10_000;

function split(weights: number[], budget: number): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const exact = weights.map((weight) => (total ? weight / total : 1 / weights.length) * budget);
  const parts = exact.map(Math.floor);
  const left = budget - parts.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, i) => ({ i, fraction: value - parts[i] })).sort((a, b) => b.fraction - a.fraction);
  for (const { i } of order.slice(0, left)) parts[i]++;
  return parts;
}

export function shownWeights(picks: Pick[]) {
  return split(
    picks.map((p) => p.weight),
    TOTAL,
  );
}

export function available(picks: Pick[]) {
  return TOTAL - picks.reduce((sum, p) => sum + (p.locked ? Math.round(p.weight * TOTAL) : 0), 0);
}

// A fixed edit, if present, takes priority over all other unlocked weights.
export function rebalance(picks: Pick[], edit?: { index: number; units: number }, equal = false): Pick[] {
  if (!picks.length) return [];
  const free = picks.filter((p) => !p.locked);
  if (!free.length)
    return shownWeights(picks).map((units, i) => ({ ...picks[i], weight: units / TOTAL, locked: false }));
  const budget = available(picks);
  const target = edit && !picks[edit.index].locked ? edit.index : -1;
  const amount = free.length === 1 ? budget : Math.max(0, Math.min(budget, Math.round(edit?.units ?? 0)));
  const others = picks.filter((p, i) => !p.locked && i !== target);
  const parts = split(
    others.map((p) => (equal ? 1 : p.weight)),
    target < 0 ? budget : budget - amount,
  );
  let next = 0;
  return picks.map((p, i) => (p.locked ? p : { ...p, weight: (i === target ? amount : parts[next++]) / TOTAL }));
}

export function addAsset(picks: Pick[], asset: TokenizedAsset) {
  const count = picks.filter((p) => !p.locked).length + 1;
  return rebalance([...picks, { asset, weight: 0 }], { index: picks.length, units: available(picks) / count });
}
