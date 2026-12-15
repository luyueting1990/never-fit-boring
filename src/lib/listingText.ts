// Turns a listing page's HTML into plain text the measurement extractor can read.
// Pulls the title, JSON-LD product descriptions and visible text; drops scripts/styles.

const ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " ",
  "&#34;": '"', "&rdquo;": '"', "&ldquo;": '"', "&rsquo;": "'", "&prime;": "′", "&Prime;": "″",
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&[a-z]+;|&#\d+;/gi, (m) => ENTITIES[m] ?? m);
}

function jsonLdDescriptions(html: string): string[] {
  const out: string[] = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      const walk = (v: unknown) => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          if (typeof o.description === "string") out.push(o.description);
          Object.values(o).forEach(walk);
        }
      };
      walk(JSON.parse(m[1]));
    } catch {}
  }
  return out;
}

/** Serialises each <table> as lines of "cell | cell", whatever markup sits inside the cells. */
function tablesToText(html: string): string {
  return html.replace(/<table[\s\S]*?<\/table>/gi, (table) => {
    const rows = table.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
    const lines = rows.map((tr) =>
      (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? [])
        .map((c) => decodeEntities(c.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim())
        .join(" | "),
    );
    return `\n${lines.join("\n")}\n`;
  });
}

export function htmlToListingText(html: string): { title?: string; text: string } {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeEntities((og?.[1] ?? t?.[1] ?? "").trim()) || undefined;

  const ld = jsonLdDescriptions(html).map((d) => decodeEntities(d.replace(/<[^>]+>/g, " ")));
  const body = decodeEntities(
    tablesToText(html.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " "))
      .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();

  return { title, text: [...ld, body].join("\n").slice(0, 60000) };
}

/** Shopify stores expose a product's JSON at <product url>.json — cleaner than the page. */
export function shopifyJsonUrl(u: URL): string | null {
  if (!/\/products\/[^/]+\/?$/.test(u.pathname)) return null;
  return `${u.origin}${u.pathname.replace(/\/$/, "")}.json`;
}
