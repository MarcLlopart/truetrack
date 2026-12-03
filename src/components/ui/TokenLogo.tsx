"use client";

import { useState } from "react";

import { initials } from "./fmt";

/**
 * Token logo from CoinGecko (the `image` field of each asset). Falls back to
 * initials when there is no image or it fails to load.
 */
export function TokenLogo({ src, label, size = 38 }: { src: string | null | undefined; label: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="avatar" style={{ width: size, height: size, flexBasis: size, fontSize: Math.max(8, size * 0.28) }} aria-hidden>
        {initials(label)}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- remote CoinGecko logos, tiny and lazy-loaded
    <img
      className="token-logo"
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
