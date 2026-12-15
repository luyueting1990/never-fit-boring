// Deterministic fit engine. No AI here: every number in the report is computed
// from measurements the shopper confirmed, and every gap is stated as a gap.

import {
  Category, Garment, GirthField, LINEAR_FIELDS, LinearField, Profile, Stretch, round,
} from "./measure";

export type Band = "too-small" | "stretch-fit" | "very-snug" | "fitted" | "relaxed" | "oversized";
export type Verdict = "likely-fits" | "may-be-tight" | "likely-too-small" | "not-enough-info";
export type Confidence = "high" | "medium" | "low";

/** How far a body measurement can exceed the garment, as a share of garment circumference. */
export const STRETCH_ALLOWANCE: Record<Stretch, number> = {
  none: 0,
  slight: 0.03,
  moderate: 0.08,
  high: 0.15,
};

/** Upper bounds (inches of ease) for very-snug / fitted / relaxed; above = oversized. */
const BANDS: Record<GirthField, [number, number, number]> = {
  chest: [1, 3, 6],
  waist: [0.5, 2, 4],
  hips: [1, 2.5, 5],
};

/** Outerwear is worn over other layers, so the first 2 in of ease is used up. */
const LAYERING_EASE_IN = 2;

export const ZONES_BY_CATEGORY: Record<Category, { critical: GirthField[]; secondary: GirthField[] }> = {
  top: { critical: ["chest"], secondary: ["waist", "hips"] },
  outerwear: { critical: ["chest"], secondary: ["waist", "hips"] },
  dress: { critical: ["chest", "waist"], secondary: ["hips"] },
  pants: { critical: ["waist", "hips"], secondary: [] },
  skirt: { critical: ["waist"], secondary: ["hips"] },
};

export interface ZoneResult {
  zone: GirthField;
  critical: boolean;
  body?: number;
  garment?: number;
  ease?: number; // garment - body, inches
  band?: Band;
  note: string;
}

export interface FavoriteComparison {
  field: GirthField | LinearField;
  garment: number;
  favorite: number;
  diff: number; // garment - favorite
  note: string;
}

export interface FitReport {
  verdict: Verdict;
  headline: string;
  confidence: Confidence;
  zones: ZoneResult[];
  favorite: FavoriteComparison[];
  preferenceNote?: string;
  unknowns: string[];
}

const ZONE_LABEL: Record<GirthField, string> = { chest: "Chest", waist: "Waist", hips: "Hips" };

export function bandFor(zone: GirthField, ease: number, garment: number, stretch: Stretch): Band {
  if (ease < 0) {
    return -ease <= garment * STRETCH_ALLOWANCE[stretch] ? "stretch-fit" : "too-small";
  }
  const [snug, fitted, relaxed] = BANDS[zone];
  if (ease < snug) return "very-snug";
  if (ease < fitted) return "fitted";
  if (ease < relaxed) return "relaxed";
  return "oversized";
}

const BAND_NOTE: Record<Band, string> = {
  "too-small": "smaller than your body, more than the fabric's stretch can cover",
  "stretch-fit": "smaller than your body; only works because the fabric stretches, so expect a close, body-hugging fit",
  "very-snug": "almost no room to move; risky in non-stretch fabric",
  fitted: "close fit with a little room",
  relaxed: "relaxed fit with comfortable room",
  oversized: "a lot of extra room; will look loose or oversized",
};

function zoneResult(zone: GirthField, critical: boolean, g: Garment, p: Profile): ZoneResult {
  const garment = g.girth[zone];
  const body = p.body[zone];
  if (garment === undefined && body === undefined) {
    return { zone, critical, note: "No garment or body measurement." };
  }
  if (garment === undefined) return { zone, critical, body, note: "Garment measurement missing." };
  if (body === undefined) return { zone, critical, garment, note: "Your body measurement is missing from your profile." };

  let ease = garment - body;
  let layering = "";
  if (g.category === "outerwear") {
    ease -= LAYERING_EASE_IN;
    layering = ` (after allowing ${LAYERING_EASE_IN} in for layers underneath)`;
  }
  const band = bandFor(zone, ease, garment, g.stretch);
  const sign = ease >= 0 ? "" : "−";
  return {
    zone, critical, body, garment, ease, band,
    note: `About ${sign}${round(Math.abs(ease))} in of ease${layering}: ${BAND_NOTE[band]}.`,
  };
}

const PREFERS: Record<Profile["preference"], Band[]> = {
  fitted: ["stretch-fit", "very-snug", "fitted"],
  regular: ["fitted", "relaxed"],
  relaxed: ["relaxed", "oversized"],
};

function compareFavorite(g: Garment, p: Profile): FavoriteComparison[] {
  const fav = p.favorite;
  if (!fav) return [];
  const out: FavoriteComparison[] = [];
  const fields: (GirthField | LinearField)[] = [...(["chest", "waist", "hips"] as GirthField[]), ...LINEAR_FIELDS];
  for (const f of fields) {
    const a = (g.girth as Record<string, number | undefined>)[f] ?? (g.linear as Record<string, number | undefined>)[f];
    const b = (fav.girth as Record<string, number | undefined>)[f] ?? (fav.linear as Record<string, number | undefined>)[f];
    if (a === undefined || b === undefined) continue;
    const diff = a - b;
    const abs = round(Math.abs(diff));
    const note =
      Math.abs(diff) <= 0.5 ? "about the same as your favorite"
        : diff > 0 ? `${abs} in bigger/longer than your favorite`
          : `${abs} in smaller/shorter than your favorite`;
    out.push({ field: f, garment: a, favorite: b, diff, note });
  }
  return out;
}

export function fitReport(g: Garment, p: Profile): FitReport {
  const { critical, secondary } = ZONES_BY_CATEGORY[g.category];
  const zones = [
    ...critical.map((z) => zoneResult(z, true, g, p)),
    ...secondary.map((z) => zoneResult(z, false, g, p)),
  ];
  const fav = compareFavorite(g, p);
  const crit = zones.filter((z) => z.critical);
  const measuredCrit = crit.filter((z) => z.band);
  const measuredAll = zones.filter((z) => z.band);

  // ---- Verdict ----
  let verdict: Verdict;
  let headline: string;
  const tooSmall = measuredAll.filter((z) => z.band === "too-small" && (z.critical || g.category !== "top"));
  const snugNoStretch = measuredCrit.filter((z) => z.band === "very-snug" && g.stretch === "none");
  if (tooSmall.length) {
    verdict = "likely-too-small";
    headline = `Likely too small at the ${tooSmall.map((z) => z.zone).join(" and ")}.`;
  } else if (measuredCrit.length < crit.length) {
    verdict = "not-enough-info";
    const missing = crit.filter((z) => !z.band).map((z) => z.zone);
    headline = `Can't call it yet: need the ${missing.join(" and ")} measurement${missing.length > 1 ? "s" : ""}.`;
  } else if (snugNoStretch.length) {
    verdict = "may-be-tight";
    headline = `May be tight at the ${snugNoStretch.map((z) => z.zone).join(" and ")} — the fabric has no stretch.`;
  } else {
    verdict = "likely-fits";
    const WORD: Record<Band, string> = {
      "too-small": "too small", "stretch-fit": "stretches to fit", "very-snug": "very snug",
      fitted: "fitted", relaxed: "relaxed", oversized: "loose",
    };
    const main = measuredCrit.map((z) => `${WORD[z.band!]} at the ${z.zone}`).join(", ");
    headline = main.charAt(0).toUpperCase() + main.slice(1) + ".";
  }

  // ---- Preference ----
  let preferenceNote: string | undefined;
  if (verdict === "likely-fits" || verdict === "may-be-tight") {
    const off = measuredCrit.filter((z) => z.band && !PREFERS[p.preference].includes(z.band));
    preferenceNote = off.length
      ? `You prefer a ${p.preference} fit; this will feel ${off.map((z) => `${z.band?.replace("-", " ")} at the ${z.zone}`).join(", ")}.`
      : `Matches your ${p.preference} fit preference in the measured areas.`;
  }

  // ---- Unknowns: always say what the numbers can't tell ----
  const unknowns: string[] = [];
  for (const z of zones) if (!z.band) unknowns.push(`${ZONE_LABEL[z.zone]}: ${z.note}`);
  if (g.category !== "pants" && g.category !== "skirt") {
    const favShoulder = fav.find((f) => f.field === "shoulder");
    if (!favShoulder) {
      unknowns.push(
        g.linear.shoulder
          ? "Shoulders: listing gives a shoulder width, but your profile has no shoulder reference. Add a favorite garment to compare."
          : "Shoulders and armholes can't be confirmed from these measurements.",
      );
    }
  }
  if (g.linear.length === undefined) {
    unknowns.push("Length not given — can't say where it will fall on you.");
  } else if (!fav.find((f) => f.field === "length")) {
    unknowns.push("Length is known, but without a favorite garment to compare we can't say exactly where it falls on you.");
  }
  if (g.category === "pants" && g.linear.rise === undefined) unknowns.push("Rise not given — can't tell where the waistband sits.");
  if (!g.material) unknowns.push("Material not given — stretch level is based on what you selected.");

  // ---- Confidence ----
  const coverage = measuredAll.length / zones.length;
  let confidence: Confidence =
    measuredCrit.length < crit.length ? "low" : coverage === 1 ? "high" : "medium";
  if (confidence === "medium" && fav.length >= 2) confidence = "high";
  if (confidence === "high" && g.category !== "pants" && g.category !== "skirt" && !fav.find((f) => f.field === "shoulder")) {
    confidence = "medium"; // shoulders remain unknown for tops
  }

  return { verdict, headline, confidence, zones, favorite: fav, preferenceNote, unknowns };
}
