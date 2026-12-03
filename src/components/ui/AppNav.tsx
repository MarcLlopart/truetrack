"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Today", icon: <path d="M3 12h4l3-8 4 16 3-8h4" /> },
  { href: "/markets", label: "Markets", icon: <path d="M4 6h16M4 12h16M4 18h10" /> },
  {
    href: "/simulate",
    label: "Simulate",
    icon: (
      <>
        <path d="M3 20h18M4 16l5-5 4 3 7-8" />
        <path d="M15 6h5v5" />
      </>
    ),
  },
  {
    href: "/wallet",
    label: "Wallet",
    icon: (
      <>
        <rect x="3" y="6" width="18" height="13" rx="3" />
        <path d="M16 12.5h2M3 9h18" />
      </>
    ),
  },
];

function isActive(pathname: string | null, href: string) {
  if (!pathname) return false;
  if (href === "/") return pathname === "/";
  if (href === "/markets") return pathname.startsWith("/markets") || pathname.startsWith("/asset");
  return pathname.startsWith(href);
}

/** Top links on desktop, bottom tab bar on mobile. Same four destinations. */
export function AppNav({ variant }: { variant: "top" | "tabbar" }) {
  const pathname = usePathname();
  if (variant === "top") {
    return (
      <nav className="nav-links" aria-label="Main">
        {ITEMS.map((it) => (
          <Link key={it.href} href={it.href} aria-current={isActive(pathname, it.href) ? "page" : undefined}>
            {it.label}
          </Link>
        ))}
      </nav>
    );
  }
  return (
    <nav className="tabbar" aria-label="Main">
      {ITEMS.map((it) => (
        <Link key={it.href} href={it.href} aria-current={isActive(pathname, it.href) ? "page" : undefined}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            {it.icon}
          </svg>
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
