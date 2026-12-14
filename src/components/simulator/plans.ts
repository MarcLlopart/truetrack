import type { DriftMode } from "@/lib/montecarlo";
import type { TokenizedAsset } from "@/lib/types";

import { rebalance } from "./allocation";
import type { Pick } from "./AssetPicker";

/** One portfolio to simulate: its assets, and the money going in. */
export interface Plan {
  id: string;
  /** Fixed colour slot 0..3: the colour follows the portfolio, not its position. */
  slot: number;
  name: string;
  picks: Pick[];
  initial: number;
  monthly: number;
}

export interface Settings {
  years: number;
  /** "auto": the real stock's history when the token tracks it; a number: token prices only, last N days. */
  historyDays: "auto" | 180 | 365;
  drift: DriftMode;
  paths: number;
}

export const MAX_PLANS = 4;
export const HORIZON_YEARS = [1, 2, 3, 5, 10] as const;
export const PATH_COUNTS = [10_000, 50_000, 100_000] as const;
/** Every run covers this many years; the horizon buttons show any part of it. */
export const SIMULATED_YEARS = 10;
/** Real returns by default; "no growth" is the alternative. */
export const DEFAULT_SETTINGS: Settings = { years: 5, historyDays: "auto", drift: "historical", paths: 100_000 };
/** Bump when defaults change in a way saved settings should not override. */
const SETTINGS_VERSION = 3;

let created = 0;

/**
 * A new plan in the first free colour slot. The id is slot + counter: unique among
 * current plans (one plan per slot), and deterministic, so prerendering stays pure.
 */
export function newPlan(existing: Plan[], from?: { initial: number; monthly: number }): Plan {
  const used = new Set(existing.map((p) => p.slot));
  const slot = [0, 1, 2, 3].find((s) => !used.has(s)) ?? existing.length;
  return {
    id: `p${slot}-${++created}`,
    slot,
    name: `Portfolio ${slot + 1}`,
    picks: [],
    initial: from?.initial ?? 1000,
    monthly: from?.monthly ?? 100,
  };
}

/** Saved in this browser only. Holdings keep the Coingecko id; prices reload fresh. */
const KEY = "truetrack:simulator:v1";

interface Stored {
  plans: { id: string; slot: number; name: string; initial: number; monthly: number; holdings: { id: string; weight: number; locked?: boolean }[] }[];
  active: number;
  settings: Settings;
  settingsVersion?: number;
}

const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** Restores saved plans against the current asset list; assets no longer listed are dropped. */
export function loadPlans(assets: TokenizedAsset[]): { plans: Plan[]; active: number; settings: Settings } | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Stored;
    const byId = new Map(assets.map((a) => [a.id, a]));
    const plans = (Array.isArray(stored.plans) ? stored.plans : []).slice(0, MAX_PLANS).map((p, i) => {
      const picks = (Array.isArray(p.holdings) ? p.holdings : []).flatMap((h) => {
        const asset = byId.get(h.id);
        return asset ? [{ asset, weight: num(h.weight, 0, 1, 0), locked: h.locked === true }] : [];
      });
      return {
        id: typeof p.id === "string" ? p.id : `p${i}`,
        slot: i,
        name: typeof p.name === "string" && p.name.trim() ? p.name.slice(0, 40) : `Portfolio ${i + 1}`,
        picks: Math.abs(picks.reduce((sum, k) => sum + k.weight, 0) - 1) > 1e-9 || picks.every(k => k.locked)
          ? rebalance(picks) : picks,
        initial: num(p.initial, 0, 1e9, 1000),
        monthly: num(p.monthly, 0, 1e7, 0),
      };
    });
    if (plans.length === 0) return null;
    // Keep saved colour slots when they are valid and distinct.
    const slots = stored.plans.slice(0, plans.length).map((p) => p.slot);
    if (slots.every((s, i) => Number.isInteger(s) && s >= 0 && s < MAX_PLANS && slots.indexOf(s) === i)) {
      plans.forEach((p, i) => (p.slot = slots[i]));
    }
    // Settings saved under older defaults reset to the current ones (plans are kept).
    const s = stored.settingsVersion === SETTINGS_VERSION && stored.settings ? stored.settings : DEFAULT_SETTINGS;
    return {
      plans,
      active: num(stored.active, 0, plans.length - 1, 0),
      settings: {
        years: HORIZON_YEARS.includes(s.years as never) ? s.years : DEFAULT_SETTINGS.years,
        historyDays: s.historyDays === 180 ? 180 : s.historyDays === 365 ? 365 : "auto",
        drift: s.drift === "zero" ? "zero" : "historical",
        paths: PATH_COUNTS.includes(s.paths as never) ? s.paths : DEFAULT_SETTINGS.paths,
      },
    };
  } catch {
    return null;
  }
}

export function savePlans(plans: Plan[], active: number, settings: Settings): void {
  const stored: Stored = {
    plans: plans.map((p) => ({
      id: p.id,
      slot: p.slot,
      name: p.name,
      initial: p.initial,
      monthly: p.monthly,
      holdings: p.picks.map((k) => ({ id: k.asset.id, weight: k.weight, locked: k.locked })),
    })),
    active,
    settings,
    settingsVersion: SETTINGS_VERSION,
  };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(stored));
  } catch {
    // Storage full or blocked (private mode): the plan still works for this visit.
  }
}
