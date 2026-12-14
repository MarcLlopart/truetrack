"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { Action, Explanation, Reason } from "@/lib/explain";

import { utcDateTime } from "../ui/fmt";

/** Reason kinds as short labels; news is "news about the stock", never the proven cause. */
const KIND_LABEL: Record<Reason["kind"], string> = {
  event: "Event",
  news: "News about the stock",
  market: "Whole market",
  sector: "Sector",
  "stock-specific": "This stock",
  session: "Market hours",
  none: "No clear driver",
};

function ActionItem({ a }: { a: Action }) {
  const body = (
    <>
      <b>{a.title}</b>
      {a.detail ? <span className="ink2"> {a.detail}</span> : null}
      {a.source ? <span className="muted small"> · {a.source}</span> : null}
    </>
  );
  if (!a.href) return <li>{body}</li>;
  const external = /^https?:\/\//.test(a.href);
  return (
    <li>
      {external ? (
        <a href={a.href} target="_blank" rel="noopener noreferrer">
          {body}
        </a>
      ) : (
        <Link href={a.href}>{body}</Link>
      )}
    </li>
  );
}

/**
 * "What might explain the move / what you can do" for one mover, from the explainer
 * (/api/explain/{rwaId}), loaded when the row opens. Until it answers (or if it
 * fails), the row's own price facts (`fallback`) are shown instead.
 */
export function WhyPanel({
  rwaId,
  fallback,
  leadId,
  gapLine = null,
}: {
  rwaId: string | null;
  fallback: string[];
  leadId: string;
  /** One line on what the price gap measures, shown first in both states. */
  gapLine?: string | null;
}) {
  const [data, setData] = useState<Explanation | null>(null);
  const [state, setState] = useState<"loading" | "done" | "error">(rwaId ? "loading" : "error");

  useEffect(() => {
    if (!rwaId) return;
    const ctrl = new AbortController();
    fetch(`/api/explain/${encodeURIComponent(rwaId)}`, { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setData((await r.json()) as Explanation);
        setState("done");
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setState("error");
      });
    return () => ctrl.abort();
  }, [rwaId]);

  if (!data) {
    return (
      <>
        {gapLine ? <p className="why-gap">{gapLine}</p> : null}
        <h3 className="why-h">Price changes</h3>
        <ul>
          {fallback.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        {state === "loading" ? (
          <p className="small muted" aria-live="polite">
            Looking for news and events…
          </p>
        ) : null}
        <div className="why-actions">
          <Link href={`/asset/${leadId}#buy`} className="btn btn-primary btn-sm">
            Buy on Solana
          </Link>
          <Link href={`/simulate?add=${leadId}`} className="btn btn-ghost btn-sm">
            Add to a simulation
          </Link>
        </div>
      </>
    );
  }


  return (
    <>
      {gapLine ? <p className="why-gap">{gapLine}</p> : null}
      <h3 className="why-h">What might explain the move</h3>
      <ol className="why-reasons">
        {data.why.map((r, i) => (
          <li key={i}>
            <span className="badge">{KIND_LABEL[r.kind]}</span> <b>{r.title}</b>
            {r.evidence.length ? (
              <ul>
                {r.evidence.map((e, j) => (
                  <li key={j} className={e.flag === "may-be-outdated" ? "why-outdated" : undefined}>
                    {e.url ? (
                      <a href={e.url} target="_blank" rel="noopener noreferrer">
                        {e.label}
                      </a>
                    ) : (
                      e.label
                    )}
                    <span className="muted small">
                      {" "}
                      · {e.source}
                      {e.at ? ` · ${utcDateTime(e.at)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>

      {data.whatYouCanDo.length ? (
        <>
          <h3 className="why-h">What you can do</h3>
          <ul className="why-do">
            {data.whatYouCanDo.map((a, i) => (
              <ActionItem key={i} a={a} />
            ))}
          </ul>
        </>
      ) : null}
      <div className="why-actions">
        <Link href={`/asset/${data.token.coinId}#buy`} className="btn btn-primary btn-sm">
          Buy on Solana
        </Link>
      </div>
      <p className="small muted">{data.disclaimer}</p>
      <p className="small muted">
        Sources: {data.sources.join(", ")}. Built {utcDateTime(data.builtAt)}.
      </p>
    </>
  );
}
