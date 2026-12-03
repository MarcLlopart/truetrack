"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { shortAddress } from "../format";
import { useWallet } from "./wallet-context";

/**
 * The one wallet entry point. Disconnected: "Connect wallet" opens Privy's
 * modal in place (no navigation), and the user stays on the page they were on.
 * Connected: the short address, with a menu (top bar) or a link to the
 * portfolio (call-to-action cards).
 */
export function WalletButton({ variant = "top" }: { variant?: "top" | "cta" }) {
  const wallet = useWallet();
  const size = variant === "top" ? "btn-sm" : "btn-block";

  // No Privy app id on this deployment: the wallet page explains and offers the read-only lookup.
  if (!wallet.configured) {
    return (
      <Link href="/wallet" className={`btn btn-primary ${size}`}>
        Connect wallet
      </Link>
    );
  }

  if (!wallet.address) {
    return (
      <button
        type="button"
        className={`btn btn-primary ${size}`}
        onClick={wallet.connect}
        // Until Privy has loaded (and restored a returning user's wallet), a click would do nothing.
        disabled={!wallet.ready}
        aria-busy={!wallet.ready}
      >
        Connect wallet
      </button>
    );
  }

  if (variant === "cta") {
    return (
      <Link href="/wallet" className={`btn btn-primary ${size}`}>
        View your portfolio
      </Link>
    );
  }
  return <AddressMenu />;
}

function AddressMenu() {
  const wallet = useWallet();
  // Open for the page it was opened on: moving to another page closes it.
  const pathname = usePathname();
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (next: boolean | ((o: boolean) => boolean)) =>
    setOpenOn((prev) => {
      const isOpen = prev === pathname;
      return (typeof next === "function" ? next(isOpen) : next) ? pathname : null;
    });
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const address = wallet.address!;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpenOn(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenOn(null);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    width: "100%",
    minHeight: 44,
    padding: "0 14px",
    border: 0,
    background: "none",
    color: "var(--ink)",
    font: "inherit",
    textAlign: "left",
    textDecoration: "none",
    cursor: "pointer",
    whiteSpace: "nowrap",
  };

  return (
    <div ref={rootRef} style={{ position: "relative" }}>
      <button
        type="button"
        className="btn btn-secondary btn-sm num"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        title={`${wallet.walletName ?? "Wallet"}: ${address}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden style={{ color: "var(--up)" }}>●</span> {shortAddress(address)}
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Wallet"
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 6px)",
            zIndex: 50,
            minWidth: 220,
            padding: "6px 0",
            background: "var(--surface)",
            border: "1px solid var(--line)",
            borderRadius: "var(--radius)",
            boxShadow: "0 8px 24px rgb(0 0 0 / 0.14)",
          }}
        >
          <div className="small ink2" style={{ padding: "6px 14px 8px" }}>
            {wallet.walletName ?? "Wallet"}
            {wallet.account ? ` · ${wallet.account}` : ""}
          </div>
          <Link href="/wallet" role="menuitem" style={item} onClick={() => setOpen(false)}>
            View portfolio
          </Link>
          <Link href="/wallet#deposit" role="menuitem" style={item} onClick={() => setOpen(false)}>
            Deposit
          </Link>
          <button
            type="button"
            role="menuitem"
            style={item}
            onClick={async () => {
              if (await copyText(address)) {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }
            }}
          >
            {copied ? "Copied ✓" : "Copy address"}
          </button>
          <button
            type="button"
            role="menuitem"
            style={{ ...item, color: "var(--down)" }}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await wallet.disconnect();
              } finally {
                setBusy(false);
                setOpen(false);
              }
            }}
          >
            {busy ? "Disconnecting…" : "Disconnect"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Copy to the clipboard; falls back to execCommand where the async API is blocked (some in-app browsers). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      el.remove();
    }
  }
}
