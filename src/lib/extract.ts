// Rule-based listing text extraction (no AI, no cost).
// Pulls measurements out of pasted listing text, e.g.
//   "P2P 19in, length 25", sleeve 23, 100% silk, no stretch"
// Every result is a suggestion — the shopper confirms before it's used.
// An LLM extractor can replace this later; it must return the same shape.

import { GarmentInput, GirthField, LinearField, ModelInfo, Stretch, Unit } from "./measure";
import { parseSizeChart, parseTagSize, SizeChart, TagSize } from "./sizechart";

export interface Extracted {
  unit?: Unit;
  girth: Partial<Record<GirthField, { value: number; kind: "flat" | "circumference" }>>;
  linear: Partial<Record<LinearField, number>>;
  stretch?: Stretch;
  material?: string;
  model?: ModelInfo; // inches
  sizeChart?: SizeChart;
  tagSize?: TagSize;
  found: string[]; // human-readable list of what was matched
}

const SIZE = String.raw`(xxs|xs|s|m|l|xl|xxl|2xl|3xl|\d{1,2}|one size|os)`;

/** Sentences describing the model in the photos ("Model is 5'9\", 32-24-35, wearing size S"). */
export function splitModelText(t: string): { model: string; rest: string } {
  const parts = t.split(/\n|(?<=[a-z"')])\.\s+|;\s+/);
  const isModel = (x: string) => /\bmodels?\b|\bmodel's\b|\b(?:she|he|they)(?:'s| is| are)\b[^.]{0,40}\b(?:wearing|tall|\d'\s*\d)|\b(?:she|he|they)\s+wears?\b|\bwear(?:s|ing) (?:a |an )?size\b/.test(x);
  const model = parts.filter(isModel);
  return { model: model.join(". "), rest: parts.filter((x) => !isModel(x)).join("\n") };
}

export function extractModel(m: string): ModelInfo | undefined {
  if (!m.trim()) return undefined;
  const out: ModelInfo = {};
  const cmText = /\d\s*cm\b/.test(m);
  const toIn = (v: number, girth: boolean) => (cmText || (girth && v > 60) ? v / 2.54 : v);

  const h1 = m.match(/(\d)\s*(?:'|ft|feet|foot)\s*(\d{1,2}(?:\.\d)?)?\s*(?:"|in(?:ches)?\b)?/);
  const h2 = m.match(/(1[4-9]\d)\s*cm/);
  const h3 = m.match(/\b(1\.[4-9]\d?)\s*m\b/);
  if (h1 && Number(h1[1]) >= 4 && Number(h1[1]) <= 7) out.height = Number(h1[1]) * 12 + Number(h1[2] ?? 0);
  else if (h2) out.height = Number(h2[1]) / 2.54;
  else if (h3) out.height = (Number(h3[1]) * 100) / 2.54;

  const trio = m.match(/\b(\d{2,3}(?:\.\d)?)\s*[-–\/x]\s*(\d{2,3}(?:\.\d)?)\s*[-–\/x]\s*(\d{2,3}(?:\.\d)?)\b/);
  if (trio) {
    out.bust = toIn(Number(trio[1]), true);
    out.waist = toIn(Number(trio[2]), true);
    out.hips = toIn(Number(trio[3]), true);
  }
  const one = (re: RegExp) => { const x = m.match(re); return x ? toIn(Number(x[1]), true) : undefined; };
  out.bust ??= one(/\b(?:bust|chest)\b\s*(?:is|of|:)?\s*(\d{2,3}(?:\.\d)?)/);
  out.waist ??= one(/\bwaist\b\s*(?:is|of|:)?\s*(\d{2,3}(?:\.\d)?)/);
  out.hips ??= one(/\bhips?\b\s*(?:is|are|of|:)?\s*(\d{2,3}(?:\.\d)?)/);

  const size = m.match(new RegExp(String.raw`wear(?:s|ing)\s+(?:a\s+|an\s+)?(?:size\s+)?(?:us\s+|uk\s+|eu\s+)?${SIZE}\b`)) ??
    m.match(new RegExp(String.raw`\bsize\s+${SIZE}\b`));
  if (size) out.size = size[1].toUpperCase();

  return Object.keys(out).length ? out : undefined;
}

const NUM = String.raw`(\d+(?:\.\d+)?|\d+\s*\d\/\d|\d\/\d)`;

function parseNum(s: string): number {
  s = s.trim();
  const mixed = s.match(/^(\d+)\s+(\d)\/(\d)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = s.match(/^(\d)\/(\d)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  return Number(s);
}

type Rule = { field: GirthField | LinearField; girth: boolean; flatByDefault?: boolean; labels: string[] };

const RULES: Rule[] = [
  { field: "chest", girth: true, flatByDefault: true, labels: ["p2p", "pit to pit", "pit-to-pit", "ptp", "armpit to armpit", "chest", "bust"] },
  { field: "waist", girth: true, labels: ["waist"] },
  { field: "hips", girth: true, labels: ["hips?", "hip"] },
  { field: "shoulder", girth: false, labels: ["shoulders?", "shoulder to shoulder"] },
  { field: "sleeve", girth: false, labels: ["sleeves?", "sleeve length"] },
  { field: "inseam", girth: false, labels: ["inseam"] },
  { field: "rise", girth: false, labels: ["front rise", "rise"] },
  { field: "length", girth: false, labels: ["total length", "overall length", "(?<!sleeve )(?<!sleeve: )length"] },
];

export function extractFromText(text: string): Extracted {
  const all = text.toLowerCase().replace(/[“”″]/g, '"').replace(/[’′]/g, "'");
  // Model details are read separately so "model's bust 32" isn't taken as the garment's chest.
  // Size-chart tables (cells joined with "|") describe body sizes, not this garment: read them separately.
  const sizeChart = parseSizeChart(all);
  const tagSize = parseTagSize(all.split("\n").filter((l) => !l.includes("|")).join("\n"));
  const split = splitModelText(all.split("\n").filter((l) => !l.includes("|")).join("\n"));
  const t = split.rest;
  const out: Extracted = { girth: {}, linear: {}, found: [], model: extractModel(split.model), sizeChart, tagSize };
  if (tagSize) out.found.push(`size: ${tagSize.raw}${tagSize.letter && tagSize.letter !== tagSize.value ? ` (about ${tagSize.letter})` : ""}`);
  if (sizeChart) out.found.push(`size chart: ${sizeChart.rows.map((r) => r.size).join(", ")}`);
  if (out.model) {
    const r = (v?: number) => (v === undefined ? "?" : String(Math.round(v * 10) / 10));
    const bits = [
      out.model.height !== undefined ? `${Math.floor(out.model.height / 12)}'${Math.round(out.model.height % 12)}"` : null,
      out.model.bust || out.model.waist || out.model.hips ? `${r(out.model.bust)}-${r(out.model.waist)}-${r(out.model.hips)} in` : null,
      out.model.size ? `wearing ${out.model.size}` : null,
    ].filter(Boolean);
    out.found.push(`model: ${bits.join(", ")}`);
  }

  // Unit: explicit cm wins if it appears more than inches.
  const cm = (t.match(/\d\s*cm\b/g) || []).length;
  const inch = (t.match(/\d\s*(?:in\b|inch|inches|")/g) || []).length;
  if (cm > inch) out.unit = "cm";
  else if (inch > 0) out.unit = "in";

  for (const r of RULES) {
    const label = r.labels.join("|");
    // "<label>: 19" / "<label> 19in" / "<label> - 19"  (label first)
    const re = new RegExp(String.raw`\b(?:${label})\b\s*(?:\((?:laid\s*)?flat\)|flat|across)?\s*[:=\-–]?\s*${NUM}\s*(?:in(?:ches|ch)?\b|cm\b|")?\s*(\((?:laid\s*)?flat\)|flat|across|around|circumference|x\s*2)?`, "i");
    const m = t.match(re);
    if (!m) continue;
    const value = parseNum(m[1]);
    if (!Number.isFinite(value) || value <= 0) continue;
    if (r.girth) {
      const around = /around|circumference/.test(m[0]);
      const flatWord = /flat|across|x\s*2/.test(m[0]);
      let kind: "flat" | "circumference" = flatWord ? "flat" : around ? "circumference" : r.flatByDefault ? "flat" : "flat";
      // Pit-to-pit is flat by definition; for waist/hips, guess from size: >25 in reads as circumference.
      if (!flatWord && !around && !r.flatByDefault) {
        const inches = out.unit === "cm" ? value / 2.54 : value;
        kind = inches > 25 ? "circumference" : "flat";
      }
      out.girth[r.field as GirthField] = { value, kind };
      out.found.push(`${r.field}: ${value} (${kind})`);
    } else if (out.linear[r.field as LinearField] === undefined) {
      out.linear[r.field as LinearField] = value;
      out.found.push(`${r.field}: ${value}`);
    }
  }

  // Stretch
  if (/\bno stretch\b|non[- ]?stretch|not stretchy|zero stretch/.test(t)) out.stretch = "none";
  else if (/very stretchy|lots of stretch|super stretchy|high stretch/.test(t)) out.stretch = "high";
  else if (/slight(?:ly)? stretch|a little stretch|minimal stretch/.test(t)) out.stretch = "slight";
  else if (/\bstretchy\b|has stretch|some stretch|good stretch/.test(t)) out.stretch = "moderate";
  if (out.stretch) out.found.push(`stretch: ${out.stretch}`);

  // Material
  const mat = t.match(/(\d{1,3}\s*%\s*[a-z]+(?:\s*[,\/&+]?\s*\d{1,3}\s*%\s*[a-z]+)*)/);
  const word = t.match(/\b(silk|cotton|linen|wool|polyester|rayon|viscose|denim|leather|satin|velvet|acetate|nylon|spandex|elastane|lycra|cashmere|chiffon|lace|knit|jersey)\b/);
  if (mat) out.material = mat[1].replace(/\s+/g, " ");
  else if (word) out.material = word[1];
  if (out.material) out.found.push(`material: ${out.material}`);
  if (!out.stretch && out.material && /spandex|elastane|lycra/.test(out.material)) {
    out.stretch = "moderate";
    out.found.push("stretch: moderate (guessed from spandex/elastane)");
  }

  return out;
}

/** Merge extracted values into an existing garment form (extracted values overwrite). */
export function applyExtracted(g: GarmentInput, e: Extracted): GarmentInput {
  return {
    ...g,
    unit: e.unit ?? g.unit,
    stretch: e.stretch ?? g.stretch,
    material: e.material ?? g.material,
    model: e.model,
    sizeChart: e.sizeChart,
    tagSize: e.tagSize,
    girth: { ...g.girth, ...e.girth },
    linear: { ...g.linear, ...e.linear },
  };
}

/** Guess the garment type from a listing title/description. Undefined when unclear. */
export function guessCategory(text: string): GarmentInput["category"] | undefined {
  const t = text.toLowerCase();
  const rules: [GarmentInput["category"], RegExp][] = [
    ["dress", /\b(dress|gown|jumpsuit|romper|playsuit|frock|sundress|slip dress)\b/],
    ["outerwear", /\b(jacket|coat|blazer|trench|parka|bomber|cardigan coat|overcoat|puffer|gilet)\b/],
    ["pants", /\b(jeans|pants|trousers|slacks|denim|chinos|joggers|leggings|shorts|culottes|501s?)\b/],
    ["skirt", /\b(skirt|skort)\b/],
    ["top", /\b(blouse|shirt|tee|t-shirt|top|tank|cami|sweater|jumper|knit|cardigan|vest|bodysuit|corset|turtleneck|polo|hoodie|sweatshirt)\b/],
  ];
  // Prefer the earliest match in the text (the title usually comes first).
  let best: { cat: GarmentInput["category"]; at: number } | undefined;
  for (const [cat, re] of rules) {
    const m = re.exec(t);
    if (m && (!best || m.index < best.at)) best = { cat, at: m.index };
  }
  return best?.cat;
}
