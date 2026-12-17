// Shop size charts ("S fits chest 34–36 in") and the item's tagged size ("It size 40").
// These describe BODY sizes per label, not the garment itself, so they give a rougher
// answer than flat garment measurements — the report says so.

import { round } from "./measure";

export type Range = [number, number]; // inches, low–high
export type ChartZone = "chest" | "waist" | "hips";

export interface SizeChartRow {
  size: string; // as printed, upper-case: "S", "M", "40"
  chest?: Range;
  waist?: Range;
  hips?: Range;
}

export interface SizeChart {
  rows: SizeChartRow[];
}

export interface TagSize {
  raw: string; // "IT 40"
  system?: "IT" | "FR" | "EU" | "UK" | "US";
  value: string; // "40", "S"
  letter?: string; // best-guess letter size: "S"
}

export const LETTERS = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL"];

/** Approximate women's conversions to letter sizes. Rough by nature — labelled "about" in the UI. */
const TO_LETTER: Record<string, Record<string, string>> = {
  IT: { "36": "XXS", "38": "XS", "40": "S", "42": "M", "44": "L", "46": "XL", "48": "XXL", "50": "3XL" },
  FR: { "32": "XXS", "34": "XS", "36": "S", "38": "M", "40": "L", "42": "XL", "44": "XXL", "46": "3XL" },
  EU: { "32": "XXS", "34": "XS", "36": "S", "38": "M", "40": "L", "42": "XL", "44": "XXL", "46": "3XL" },
  UK: { "4": "XXS", "6": "XS", "8": "S", "10": "M", "12": "L", "14": "XL", "16": "XXL", "18": "3XL" },
  US: { "0": "XXS", "2": "XS", "4": "S", "6": "S", "8": "M", "10": "M", "12": "L", "14": "XL", "16": "XXL" },
};

function normLetter(s: string): string {
  const u = s.toUpperCase().replace(/\s+/g, "");
  if (u === "2XL" || u === "XXL") return "XXL";
  if (u === "XXXL" || u === "3XL") return "3XL";
  if (u === "2XS" || u === "XXS") return "XXS";
  return u;
}

function parseRange(cell: string, toIn: (v: number) => number): Range | undefined {
  const m = cell.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/);
  if (m) return [toIn(Number(m[1])), toIn(Number(m[2]))];
  const one = cell.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
  if (one) { const v = toIn(Number(one[1])); return [v, v]; }
  return undefined;
}

/** Finds a size table in page text (cells separated by "|"). Prefers an inch table when both exist. */
export function parseSizeChart(text: string): SizeChart | undefined {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const charts: { chart: SizeChart; inches: boolean }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].split("|").map((c) => c.trim().toLowerCase()).filter(Boolean);
    if (head.length < 3 || !/^size\b/.test(head[0])) continue;
    const col = (re: RegExp) => head.findIndex((h) => re.test(h));
    const idx: Record<ChartZone, number> = { chest: col(/chest|bust/), waist: col(/waist/), hips: col(/\bhips?\b/) };
    if (Object.values(idx).filter((x) => x > 0).length < 2) continue;
    const cm = head.some((h) => /\bcm\b|centim/.test(h));
    const toIn = (v: number) => (cm ? v / 2.54 : v);
    const rows: SizeChartRow[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const cells = lines[j].split("|").map((c) => c.trim()).filter(Boolean);
      if (cells.length < 2 || !/^(?:\d{1,2}|[2-4]?x{0,3}[sml]|xxs|xs|xl|xxl|xxxl|[234]xl|one size)$/i.test(cells[0])) break;
      const row: SizeChartRow = { size: normLetter(cells[0]) };
      for (const z of ["chest", "waist", "hips"] as ChartZone[]) {
        if (idx[z] > 0 && cells[idx[z]]) row[z] = parseRange(cells[idx[z]], toIn);
      }
      rows.push(row);
    }
    if (rows.length >= 2) charts.push({ chart: { rows }, inches: !cm });
  }
  return (charts.find((c) => c.inches) ?? charts[0])?.chart;
}

/** The item's tagged size: "It size 40", "size M", "tagged S", "US 6", "fits like a medium". */
export function parseTagSize(text: string): TagSize | undefined {
  const t = text.toLowerCase();
  const sys = String.raw`(it|ita|italian|fr|french|eu|uk|us)`;
  const val = String.raw`(xxs|xs|s|m|l|xl|xxl|xxxl|[23]xl|\d{1,2})`;
  const pats = [
    new RegExp(String.raw`\b${sys}\.?\s*size\s*:?\s*${val}\b`),            // it size 40
    new RegExp(String.raw`\bsize\s*:?\s*${sys}\.?\s*${val}\b`),            // size it 40
    new RegExp(String.raw`\b(?:tagged|labell?ed|marked)\s*(?:size\s*)?${sys}?\.?\s*${val}\b`),
    new RegExp(String.raw`\bsize\s*:?\s*()${val}\b`),                      // size M
    /\b()(xxs|xs|xxl|xxxl|[23]xl|xl)\b/,                                   // "... Bow Dress XXS TINY"
    /\bfits? (?:like )?(?:an? )?()(x-?small|small|medium|large|x-?large)\b/,  // fits like a small
  ];
  for (const re of pats) {
    const m = t.match(re);
    if (!m) continue;
    const rawSys = m[1];
    const WORD: Record<string, string> = { "x-small": "XS", xsmall: "XS", small: "S", medium: "M", large: "L", "x-large": "XL", xlarge: "XL" };
    const value = WORD[m[2]] ?? normLetter(m[2]);
    const system = rawSys
      ? (rawSys.startsWith("it") ? "IT" : rawSys.startsWith("fr") ? "FR" : rawSys.toUpperCase()) as TagSize["system"]
      : undefined;
    // A bare number like "Size 16" is a US size on US shops (0–16); other numbers stay unmatched.
    const assumed = !system && /^\d+$/.test(value) && TO_LETTER.US[value] ? "US" : undefined;
    const letter = LETTERS.includes(value) ? value : (system ?? assumed) ? TO_LETTER[(system ?? assumed)!]?.[value] : undefined;
    return { raw: `${system ? system + " " : ""}${value}`, system: system ?? assumed, value, letter };
  }
  return undefined;
}

export interface ChartComparison {
  standard?: boolean; // compared with a standard chart because the shop gave only a size
  row?: SizeChartRow;
  best?: string; // the chart size that fits the shopper best
  lines: { zone: ChartZone; you: number; range: Range; note: string; tone: "in" | "edge" | "small" | "big" }[];
  summary: string;
}

/** Compare the shopper's body with the chart row for the item's size. */
export function compareToChart(body: Partial<Record<ChartZone, number>>, chart: SizeChart, tag?: TagSize): ChartComparison {
  const row = tag
    ? chart.rows.find((r) => r.size === tag.value) ?? (tag.letter ? chart.rows.find((r) => r.size === tag.letter) : undefined)
    : undefined;
  if (!tag) return { lines: [], summary: "The shop has a size chart, but the item's size isn't listed." };
  if (!row) return { lines: [], summary: `The item is size ${tag.raw}, but that size isn't in the shop's chart.` };

  const lines: ChartComparison["lines"] = [];
  for (const zone of ["chest", "waist", "hips"] as ChartZone[]) {
    const you = body[zone];
    const range = row[zone];
    if (you === undefined || !range) continue;
    const [lo, hi] = range;
    let tone: ChartComparison["lines"][number]["tone"];
    let note: string;
    if (you >= lo && you <= hi) { tone = "in"; note = "inside this size's range"; }
    else if (you > hi) {
      const d = round(you - hi);
      tone = you - hi <= 1 ? "edge" : "small";
      note = tone === "edge" ? `${d} in above this size's range — likely snug` : `${d} in above this size's range — likely too small`;
    } else {
      const d = round(lo - you);
      tone = lo - you <= 1 ? "edge" : "big";
      note = tone === "edge" ? `${d} in under this size's range — likely a bit loose` : `${d} in under this size's range — likely loose`;
    }
    lines.push({ zone, you, range, note, tone });
  }
  const label = tag.letter && tag.letter !== tag.value ? `${tag.raw} (about ${row.size})` : tag.raw;
  const best = bestSizeFor(body, chart);
  const better = best && best !== row.size ? ` The chart puts you in ${best}.` : "";
  const small = lines.filter((l) => l.tone === "small");
  const big = lines.filter((l) => l.tone === "big");
  const edge = lines.filter((l) => l.tone === "edge");
  const zones = (ls: typeof lines) => ls.map((l) => l.zone).join(" and ");
  const summary = !lines.length
    ? `The item is size ${label}. Add your measurements to compare with the shop's chart.`
    : small.length
      ? `Size ${label} is likely too small for you at the ${zones(small)}.${better}`
      : big.length
        ? `Size ${label} will likely be loose on you at the ${zones(big)}.${better}`
        : edge.length
          ? `Size ${label} is about your size, but on the edge at the ${zones(edge)}.${better}`
          : `Size ${label} matches your measurements in the shop's chart.`;
  return { row, lines, summary, best };
}

/** The chart size whose ranges hold most of the shopper's measurements (closest on a tie). */
export function bestSizeFor(body: Partial<Record<ChartZone, number>>, chart: SizeChart): string | undefined {
  let best: { size: string; hits: number; dist: number } | undefined;
  for (const r of chart.rows) {
    let hits = 0, dist = 0, any = false;
    for (const z of ["chest", "waist", "hips"] as ChartZone[]) {
      const you = body[z], range = r[z];
      if (you === undefined || !range) continue;
      any = true;
      if (you >= range[0] && you <= range[1]) hits++;
      else dist += Math.min(Math.abs(you - range[0]), Math.abs(you - range[1]));
    }
    if (!any) continue;
    if (!best || hits > best.hits || (hits === best.hits && dist < best.dist)) best = { size: r.size, hits, dist };
  }
  return best?.size;
}

/** Compare the item's size with the size the shopper usually wears. */
export function compareUsualSize(usual: string | undefined, tag: TagSize | undefined, usualLabel?: string) {
  if (!usual || !tag?.letter) return undefined;
  const label = usualLabel ?? usual;
  const a = LETTERS.indexOf(usual), b = LETTERS.indexOf(tag.letter);
  if (a < 0 || b < 0) return undefined;
  const steps = b - a; // + = item is bigger than usual
  const item = tag.letter !== tag.value ? `${tag.raw} (about ${tag.letter})` : tag.raw;
  const title = steps === 0 ? "Your usual size." : steps < 0
    ? `${Math.abs(steps) === 1 ? "One size" : `${Math.abs(steps)} sizes`} smaller than you wear.`
    : `${steps === 1 ? "One size" : `${steps} sizes`} bigger than you wear.`;
  const note = steps === 0
    ? `This is size ${item}, the size you usually wear.`
    : `This is size ${item}; you usually wear ${label}.`;
  return { usual, item, steps, title, note };
}

/**
 * Typical modern US women's body measurements (inches) per letter size, used only when the
 * shopper gave a usual size but no measurements. Midpoints of common retailer charts.
 * Vintage labels run smaller than modern ones, which is why this keys off today's sizes.
 */
export const STANDARD_BODY: Record<string, { chest: number; waist: number; hips: number }> = {
  XXS: { chest: 30, waist: 23, hips: 33 },
  XS: { chest: 31.5, waist: 24.5, hips: 34.5 },
  S: { chest: 33.5, waist: 26.5, hips: 36.5 },
  M: { chest: 35.5, waist: 28.5, hips: 38.5 },
  L: { chest: 38, waist: 31, hips: 41 },
  XL: { chest: 41, waist: 34, hips: 44 },
  XXL: { chest: 44, waist: 37, hips: 47 },
  "3XL": { chest: 47, waist: 40, hips: 50 },
};

export type SizeSystem = "Letter" | "US" | "UK" | "IT" | "EU";
export const SIZE_OPTIONS: Record<SizeSystem, string[]> = {
  Letter: ["XS", "S", "M", "L", "XL", "XXL"],
  US: ["0", "2", "4", "6", "8", "10", "12", "14", "16"],
  UK: ["4", "6", "8", "10", "12", "14", "16", "18"],
  IT: ["36", "38", "40", "42", "44", "46", "48", "50"],
  EU: ["32", "34", "36", "38", "40", "42", "44", "46"],
};

/** The shopper's usual size in any system → letter size (approximate for numbers). */
export function usualToLetter(system: SizeSystem, value: string): string | undefined {
  if (system === "Letter") return value;
  return TO_LETTER[system === "EU" ? "EU" : system]?.[value];
}

/** A standard modern chart (±1 in around typical measurements) for items that only give a size label. */
export function standardChart(): SizeChart {
  return {
    rows: Object.entries(STANDARD_BODY).map(([size, b]) => ({
      size,
      chest: [b.chest - 1, b.chest + 1] as Range,
      waist: [b.waist - 1, b.waist + 1] as Range,
      hips: [b.hips - 1, b.hips + 1] as Range,
    })),
  };
}
