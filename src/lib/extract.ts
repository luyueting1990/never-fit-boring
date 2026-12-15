// Rule-based listing text extraction (no AI, no cost).
// Pulls measurements out of pasted listing text, e.g.
//   "P2P 19in, length 25", sleeve 23, 100% silk, no stretch"
// Every result is a suggestion — the shopper confirms before it's used.
// An LLM extractor can replace this later; it must return the same shape.

import { GarmentInput, GirthField, LinearField, Stretch, Unit } from "./measure";

export interface Extracted {
  unit?: Unit;
  girth: Partial<Record<GirthField, { value: number; kind: "flat" | "circumference" }>>;
  linear: Partial<Record<LinearField, number>>;
  stretch?: Stretch;
  material?: string;
  found: string[]; // human-readable list of what was matched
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
  const t = text.toLowerCase().replace(/[“”″]/g, '"').replace(/[’′]/g, "'");
  const out: Extracted = { girth: {}, linear: {}, found: [] };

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
    girth: { ...g.girth, ...e.girth },
    linear: { ...g.linear, ...e.linear },
  };
}
