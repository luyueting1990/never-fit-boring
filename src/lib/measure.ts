// Measurement normalization: units (in/cm) and flat vs circumference.
// Everything internal is stored in inches, as circumference for girth zones.

export type Unit = "in" | "cm";
export type GirthKind = "flat" | "circumference";

export const CM_PER_IN = 2.54;

export function toInches(value: number, unit: Unit): number {
  return unit === "cm" ? value / CM_PER_IN : value;
}

export function fromInches(value: number, unit: Unit): number {
  return unit === "cm" ? value * CM_PER_IN : value;
}

/** A flat (laid-flat, one side) girth measurement doubles to circumference. */
export function toCircumference(value: number, kind: GirthKind): number {
  return kind === "flat" ? value * 2 : value;
}

export function round(n: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function fmt(inches: number, unit: Unit): string {
  return `${round(fromInches(inches, unit), 1)} ${unit}`;
}

// ---------- Garment ----------

export type Stretch = "none" | "slight" | "moderate" | "high";
export type Category = "top" | "dress" | "outerwear" | "pants" | "skirt";

export const GIRTH_FIELDS = ["chest", "waist", "hips"] as const;
export const LINEAR_FIELDS = ["length", "shoulder", "sleeve", "inseam", "rise"] as const;
export type GirthField = (typeof GIRTH_FIELDS)[number];
export type LinearField = (typeof LINEAR_FIELDS)[number];

export interface GirthInput {
  value: number;
  kind: GirthKind;
}

/** The model wearing the piece in the listing photos (all inches). */
export interface ModelInfo {
  height?: number;
  bust?: number;
  waist?: number;
  hips?: number;
  size?: string;
}

export interface GarmentInput {
  model?: ModelInfo;
  sizeChart?: import("./sizechart").SizeChart; // shop's body-size chart (inches)
  tagSize?: import("./sizechart").TagSize; // the item's labelled size
  category: Category;
  stretch: Stretch;
  unit: Unit;
  material?: string;
  girth: Partial<Record<GirthField, GirthInput>>;
  linear: Partial<Record<LinearField, number>>;
}

/** Normalized garment: inches, girths as circumference. */
export interface Garment {
  model?: ModelInfo;
  sizeChart?: import("./sizechart").SizeChart;
  tagSize?: import("./sizechart").TagSize;
  category: Category;
  stretch: Stretch;
  material?: string;
  girth: Partial<Record<GirthField, number>>;
  linear: Partial<Record<LinearField, number>>;
}

export function normalizeGarment(g: GarmentInput): Garment {
  const girth: Garment["girth"] = {};
  for (const f of GIRTH_FIELDS) {
    const m = g.girth[f];
    if (m && Number.isFinite(m.value) && m.value > 0) {
      girth[f] = toCircumference(toInches(m.value, g.unit), m.kind);
    }
  }
  const linear: Garment["linear"] = {};
  for (const f of LINEAR_FIELDS) {
    const v = g.linear[f];
    if (v !== undefined && Number.isFinite(v) && v > 0) linear[f] = toInches(v, g.unit);
  }
  return { category: g.category, stretch: g.stretch, material: g.material, girth, linear, model: g.model, sizeChart: g.sizeChart, tagSize: g.tagSize };
}

// ---------- Profile ----------

export type FitPreference = "fitted" | "regular" | "relaxed";

export interface ProfileInput {
  unit: Unit;
  height?: number;
  bust?: number; // body circumference
  waist?: number;
  hips?: number;
  preference: FitPreference;
  usualSize?: string; // letter size they usually wear (derived): "S"
  usualSystem?: "Letter" | "US" | "UK" | "IT" | "EU";
  usualValue?: string; // as picked: "40" (IT)
  favorite?: GarmentInput; // optional: a garment that fits them well
}

export interface Profile {
  height?: number;
  body: Partial<Record<GirthField, number>>; // chest = bust
  preference: FitPreference;
  usualSize?: string;
  usualLabel?: string; // "IT 40" or "S"
  favorite?: Garment;
}

export function normalizeProfile(p: ProfileInput): Profile {
  const pos = (v?: number) => (v !== undefined && Number.isFinite(v) && v > 0 ? toInches(v, p.unit) : undefined);
  const body: Profile["body"] = {};
  const b = pos(p.bust), w = pos(p.waist), h = pos(p.hips);
  if (b) body.chest = b;
  if (w) body.waist = w;
  if (h) body.hips = h;
  return {
    height: pos(p.height),
    body,
    preference: p.preference,
    usualSize: p.usualSize,
    usualLabel: p.usualSystem && p.usualValue ? (p.usualSystem === "Letter" ? p.usualValue : `${p.usualSystem} ${p.usualValue}`) : p.usualSize,
    favorite: p.favorite ? normalizeGarment(p.favorite) : undefined,
  };
}
