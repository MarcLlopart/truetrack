import assert from "node:assert/strict";
import type { TokenizedAsset } from "../src/lib/types";
import { addAsset, available, rebalance, shownWeights } from "../src/components/simulator/allocation";

const asset = { id: "test" } as TokenizedAsset;
const mix = (...weights: number[]) => weights.map(weight => ({ asset, weight }));
const base = mix(0.5, 0.3, 0.2);
const locked = [{ ...base[0], locked: true }, ...base.slice(1)];
assert.deepEqual(shownWeights(rebalance(locked, { index: 1, units: 3050 })), [5000, 3050, 1950]);
assert.deepEqual(shownWeights(rebalance(locked, undefined, true)), [5000, 2500, 2500]);
assert.deepEqual(shownWeights(rebalance(locked, { index: 1, units: 9000 })), [5000, 5000, 0]);
assert.deepEqual(shownWeights(rebalance(locked.slice(0, 2))), [5000, 5000]);
assert.deepEqual(shownWeights(rebalance(mix(1), { index: 0, units: 100 })), [10000]);
assert.deepEqual(shownWeights(rebalance(mix(1, 0, 0), { index: 0, units: 4000 })), [4000, 3000, 3000]);
assert.deepEqual(shownWeights(rebalance(mix(0, 0, 0))), [3334, 3333, 3333]);
assert.deepEqual(shownWeights(addAsset(locked, asset)), [5000, 2000, 1333, 1667]);
assert.deepEqual(shownWeights(addAsset([], asset)), [10000]);

for (let size = 2; size <= 10; size++) {
  for (let count = 0; count < size; count++) {
    const picks = rebalance(Array.from({ length: size }, (_, i) => ({ asset, weight: i + 1 })))
      .map((p, i) => ({ ...p, locked: i < count }));
    const max = available(picks);
    for (const units of [0, 1, 1234, max - 1, max, 10000]) {
      const result = rebalance(picks, { index: count, units });
      const shown = shownWeights(result);
      assert.equal(shown.reduce((a,b) => a + b, 0), 10000);
      assert.ok(Math.abs(result.reduce((s,p) => s + p.weight, 0) - 1) < 1e-10);
      assert.equal(shown[count], count === size - 1 ? max : Math.min(units, max));
      assert.deepEqual(result.slice(0, count), picks.slice(0, count));
    }
  }
}
console.log("Allocation checks passed");
