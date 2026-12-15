// POST /api/listing { url } → { title, text } read from a public listing page.
// Free: no scraping service. Many big marketplaces block server fetches; the
// client then falls back to "paste the description" or the Chrome extension.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { htmlToListingText, shopifyJsonUrl } from "@/lib/listingText";

const MAX_BYTES = 3_000_000;
const TIMEOUT_MS = 9000;

function isPrivate(ip: string): boolean {
  if (ip.includes(":")) {
    const l = ip.toLowerCase();
    return l === "::1" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80") || l.startsWith("::ffff:127.") || l === "::";
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

async function safeUrl(raw: string): Promise<URL | null> {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return null;
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((r) => r.address);
  if (!ips.length || ips.some(isPrivate)) return null;
  return u;
}

async function fetchText(url: string): Promise<{ ok: boolean; status: number; body: string; type: string; location: string | null }> {
  const res = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; NeverFitBoring/0.1; +https://never-fit-boring.vercel.app)",
      accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      "accept-language": "en-US,en;q=0.8",
    },
  });
  const reader = res.body?.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel(); break; }
      chunks.push(value);
    }
  }
  const body = new TextDecoder().decode(Buffer.concat(chunks));
  return { ok: res.ok, status: res.status, body, type: res.headers.get("content-type") ?? "", location: res.headers.get("location") };
}

/** Follow up to 3 redirects, re-checking every hop against private addresses. */
async function fetchSafe(start: URL) {
  let u = start;
  for (let i = 0; i < 4; i++) {
    const r = await fetchText(u.href);
    if (r.status >= 300 && r.status < 400) {
      const next = r.location ? await safeUrl(new URL(r.location, u).href) : null;
      if (!next) return r;
      u = next;
      continue;
    }
    return r;
  }
  return { ok: false, status: 310, body: "", type: "", location: null };
}

export async function POST(req: Request) {
  const { url } = (await req.json().catch(() => ({}))) as { url?: string };
  const u = url ? await safeUrl(url) : null;
  if (!u) return Response.json({ error: "That doesn't look like a public web link." }, { status: 400 });

  try {
    // Shopify product JSON: a clean title + description. The page itself is still read
    // below, because size guides usually live in the theme, not the description.
    let shop: { title?: string; text: string } | null = null;
    const sj = shopifyJsonUrl(u);
    if (sj) {
      const s = await fetchSafe(new URL(sj)).catch(() => null);
      if (s?.ok && s.type.includes("json")) {
        try {
          const p = JSON.parse(s.body).product;
          if (p?.body_html) shop = { title: p.title, text: htmlToListingText(`<div>${p.body_html}</div>`).text };
        } catch {}
      }
    }

    const r = await fetchSafe(u).catch(() => null);
    const page = r?.ok && r.body ? htmlToListingText(r.body) : null;
    if (shop) {
      return Response.json({ title: shop.title, text: [shop.text, page?.text ?? ""].join("\n"), source: "shopify" });
    }
    if (!page || page.text.length < 80) {
      return Response.json({ error: "blocked", status: r?.status }, { status: 502 });
    }
    return Response.json({ title: page.title, text: page.text, source: "page" });
  } catch {
    return Response.json({ error: "blocked" }, { status: 502 });
  }
}
