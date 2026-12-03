export const usd = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(v)
    ? "$—"
    : v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });

export const usdCompact = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v)
    ? "$—"
    : v.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });

export const num = (v: number, max = 6) => v.toLocaleString("en-US", { maximumFractionDigits: max });

export const pct = (v: number | null | undefined, digits = 1) =>
  v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(digits)}%`;

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? `Request failed (HTTP ${res.status}).`);
  return body;
}
