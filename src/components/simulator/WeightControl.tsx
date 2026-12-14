"use client";

import { useRef, useState } from "react";
import type { Pick } from "./AssetPicker";
import { available, rebalance } from "./allocation";

interface Props {
  picks: Pick[];
  index: number;
  units: number;
  onChange: (picks: Pick[]) => void;
}

export function WeightControl({ picks, index, units, onChange }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const dragStart = useRef<Pick[] | null>(null);
  const { asset, locked } = picks[index];
  const max = available(picks);
  const fixed = locked || picks.filter((p) => !p.locked).length < 2 || !max;
  const percent = units / 100;
  const change = (value: number, base = picks) => onChange(rebalance(base, { index, units: value }));
  const value = draft?.trim().replace(",", ".") ?? "";
  const invalid = !!value && (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value) || Number(value) > max / 100);
  const cancel = useRef(false);

  return (
    <>
      <div className="weight-controls">
        <input
          type="range"
          min={0}
          max={locked ? 100 : max / 100}
          step={0.01}
          value={percent}
          disabled={fixed}
          aria-label={`Share of ${asset.symbol}`}
          aria-valuetext={`${percent}%`}
          onPointerDown={() => {
            dragStart.current = picks;
          }}
          onPointerUp={() => {
            dragStart.current = null;
          }}
          onPointerCancel={() => {
            dragStart.current = null;
          }}
          onBlur={() => {
            dragStart.current = null;
          }}
          onKeyDown={(event) => {
            const direction = ["ArrowUp", "ArrowRight"].includes(event.key)
              ? 1
              : ["ArrowDown", "ArrowLeft"].includes(event.key)
                ? -1
                : 0;
            if (direction) {
              event.preventDefault();
              change(units + direction * (event.shiftKey ? 500 : 100));
            }
          }}
          onChange={(event) => {
            // Derive every pointer move from the same mix, even after dragging to 100%.
            const value = Number(event.target.value);
            change(value === max / 100 ? max : Math.round(value) * 100, dragStart.current ?? picks);
          }}
        />
        <div className="weight-stepper">
          <button
            type="button"
            className="btn"
            aria-label={`Decrease ${asset.symbol} by one percentage point`}
            disabled={fixed || units === 0}
            onClick={() => change(units - 100)}
          >
            −
          </button>
          <label>
            <input
              type="text"
              inputMode="decimal"
              aria-label={`${asset.symbol} percentage`}
              aria-invalid={invalid}
              disabled={fixed}
              value={draft ?? String(percent)}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setDraft(event.target.value.replace(/%$/, ""))}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  cancel.current = true;
                  event.currentTarget.blur();
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
              onBlur={() => {
                if (!cancel.current && value && !invalid && Number(value) !== percent) change(Number(value) * 100);
                cancel.current = false;
                setDraft(null);
              }}
            />
            <span>%</span>
          </label>
          <button
            type="button"
            className="btn"
            aria-label={`Increase ${asset.symbol} by one percentage point`}
            disabled={fixed || units >= max}
            onClick={() => change(units + 100)}
          >
            +
          </button>
        </div>
      </div>
      {invalid && (
        <div className="small" role="alert">
          Enter 0 to {max / 100}% with up to two decimal places.
        </div>
      )}
    </>
  );
}
