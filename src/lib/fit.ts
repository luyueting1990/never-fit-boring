// Deterministic fit engine. No AI here: every number in the report is computed
// from measurements the shopper confirmed, and every gap is stated as a gap.

import { compareToChart, compareUsualSize, STANDARD_BODY, standardChart } from "./sizechart";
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

export interface ModelComparison {
  zone: "bust" | "waist" | "hips" | "height";
  you: number;
  model: number;
  diff: number; // you - model, inches
  note: string;
}

export interface FitReport {
  estimated?: GirthField[]; // body zones filled in from the usual size
  usual?: ReturnType<typeof compareUsualSize>;
  chart?: import("./sizechart").ChartComparison & { tag?: string };
  model?: { size?: string; comparisons: ModelComparison[]; summary: string };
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
    const [more, less] = f === "shoulder" ? ["wider", "narrower"]
      : f === "chest" || f === "waist" || f === "hips" ? ["bigger", "smaller"] : ["longer", "shorter"];
    const note =
      Math.abs(diff) <= 0.5 ? "about the same as your piece that fits"
        : `${abs} in ${diff > 0 ? more : less} than your piece that fits`;
    out.push({ field: f, garment: a, favorite: b, diff, note });
  }
  return out;
}

function listWords(w: string[]): string {
  return w.length <= 1 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
}

export function compareToModel(g: Garment, p: Profile): FitReport["model"] {
  const m = g.model;
  if (!m) return undefined;
  const pairs: [ModelComparison["zone"], number | undefined, number | undefined][] = [
    ["bust", p.body.chest, m.bust],
    ["waist", p.body.waist, m.waist],
    ["hips", p.body.hips, m.hips],
    ["height", p.height, m.height],
  ];
  const comparisons: ModelComparison[] = [];
  for (const [zone, you, model] of pairs) {
    if (you === undefined || model === undefined) continue;
    const diff = you - model;
    const a = round(Math.abs(diff));
    let note: string;
    if (zone === "height") {
      note = Math.abs(diff) <= 1 ? "about the model's height — length should fall where it does in the photos"
        : diff > 0 ? `${a} in taller than the model — it will sit higher / look shorter on you`
          : `${a} in shorter than the model — it will fall lower / look longer on you`;
    } else {
      note = Math.abs(diff) <= 1 ? "about the same as the model — expect the fit in the photos"
        : diff > 0 ? `${a} in bigger than the model — about ${a} in snugger on you than in the photos`
          : `${a} in smaller than the model — about ${a} in looser on you than in the photos`;
    }
    comparisons.push({ zone, you, model, diff, note });
  }
  if (!comparisons.length && !m.size) return undefined;
  const tight = comparisons.filter((c) => c.zone !== "height" && c.diff > 1);
  const summary = !comparisons.length
    ? `The model wears ${m.size}. Add your measurements to compare.`
    : tight.length
      ? `Compared with the model${m.size ? ` (wearing ${m.size})` : ""}, it will fit you snugger at the ${listWords(tight.map((c) => c.zone))}. Check how loose it looks on the model in the photos.`
      : `Compared with the model${m.size ? ` (wearing ${m.size})` : ""}, it should fit you the same or looser than in the photos.`;
  return { size: m.size, comparisons, summary };
}

/** Fill missing body measurements from the shopper's usual (modern) size. Returns which zones were estimated. */
export function withEstimates(p: Profile): { profile: Profile; estimated: GirthField[] } {
  const std = p.usualSize ? STANDARD_BODY[p.usualSize] : undefined;
  if (!std) return { profile: p, estimated: [] };
  const body = { ...p.body };
  const estimated: GirthField[] = [];
  for (const z of ["chest", "waist", "hips"] as GirthField[]) {
    if (body[z] === undefined) { body[z] = std[z]; estimated.push(z); }
  }
  return { profile: { ...p, body }, estimated };
}

export function fitReport(g: Garment, input: Profile): FitReport {
  const { profile: p, estimated } = withEstimates(input);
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
  const pantsLength = (g.category === "pants" && g.linear.inseam !== undefined);
  if (pantsLength) {
    // inseam tells us where trousers fall; nothing extra to flag
  } else if (g.linear.length === undefined) {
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

  const body = { chest: p.body.chest, waist: p.body.waist, hips: p.body.hips };
  const realBody = estimated.length < 3; // at least one measurement the shopper typed in
  const chart = g.sizeChart
    ? { ...compareToChart(body, g.sizeChart, g.tagSize), tag: g.tagSize?.raw }
    : g.tagSize?.letter && realBody
      ? { ...compareToChart(body, standardChart(), { ...g.tagSize, value: g.tagSize.letter }), tag: g.tagSize.raw, standard: true }
      : g.tagSize
        ? { lines: [], summary: `The item is size ${g.tagSize.raw}${g.tagSize.letter && g.tagSize.letter !== g.tagSize.value ? ` (about ${g.tagSize.letter})` : ""}.`, tag: g.tagSize.raw }
        : undefined;
  if (verdict === "not-enough-info" && chart?.lines.length) {
    headline = "No garment measurements, so this compares you with the shop's size chart.";
  }
  if (chart?.lines.length) unknowns.push(chart.standard
    ? "The shop gives only a size label, so this uses a standard modern size chart. Vintage and brand sizing can run differently."
    : "A size chart shows the body each size is made for, not this piece's own measurements — vintage sizing can differ.");
  const model = compareToModel(g, p);
  if (verdict === "not-enough-info" && model?.comparisons.length && !chart?.lines.length) {
    headline = "No garment measurements, so this compares you with the model in the photos.";
  }
  if (model) unknowns.push("The model comparison is only as good as how the piece looks on the model — snug or loose — in the photos.");

  if (estimated.length) {
    unknowns.unshift(`Your ${estimated.join(", ")} ${estimated.length > 1 ? "are" : "is"} estimated from your usual size (${p.usualLabel ?? p.usualSize}). Add your measurements for a closer check.`);
    if (confidence === "high") confidence = "medium";
  }
  return { verdict, headline, confidence, zones, favorite: fav, preferenceNote, unknowns, model, chart, usual: compareUsualSize(p.usualSize, g.tagSize, p.usualLabel), estimated };
}

export type Tone = "accent" | "warn" | "alert" | "muted";

/** The quick answer: a few-word title, one short line, and one word per body area. Shared by site and plugin. */
export function reportTitle(r: FitReport): { title: string; tone: Tone; sub?: string; cells: { zone: string; word: string; tone: Tone }[] } {
  const BAND: Record<Band, [string, Tone]> = {
    "too-small": ["too small", "alert"], "stretch-fit": ["snug", "warn"], "very-snug": ["tight", "warn"],
    fitted: ["fits", "accent"], relaxed: ["fits", "accent"], oversized: ["loose", "warn"],
  };
  const sized = r.usual?.note;

  if (r.verdict !== "not-enough-info") {
    const t: Record<Exclude<Verdict, "not-enough-info">, [string, Tone]> = {
      "likely-fits": ["Likely fits.", "accent"], "may-be-tight": ["May be tight.", "warn"], "likely-too-small": ["Too small.", "alert"],
    };
    const [title, tone] = t[r.verdict];
    const cells = r.zones.filter((z) => z.band).map((z) => ({ zone: z.zone, word: BAND[z.band!][0], tone: BAND[z.band!][1] }));
    return { title, tone, sub: sized ?? r.headline, cells };
  }

  // With no real measurements, the item's size vs the size they wear is the clearest answer.
  if (r.usual && (r.estimated?.length ?? 0) === 3) {
    const a = Math.abs(r.usual.steps);
    return { title: r.usual.title, tone: a === 0 ? "accent" : a === 1 ? "warn" : "alert", sub: `Size ${r.usual.item}`, cells: [] };
  }

  const c = r.chart;
  if (c?.lines.length) {
    const word = (t: string, you: number, hi: number): [string, Tone] =>
      t === "in" ? ["fits", "accent"] : t === "small" ? ["too small", "alert"] : t === "big" ? ["loose", "warn"] : you > hi ? ["snug", "warn"] : ["a bit loose", "warn"];
    const cells = c.lines.map((l) => { const [w, tone] = word(l.tone, l.you, l.range[1]); return { zone: l.zone, word: w, tone }; });
    const has = (t: string) => c.lines.some((l) => l.tone === t);
    const [title, tone]: [string, Tone] = has("small") ? ["Likely too small.", "alert"] : has("big") ? ["Likely loose.", "warn"]
      : has("edge") ? ["Close fit.", "warn"] : ["Should fit.", "accent"];
    const size = c.tag ? `Size ${c.tag}` : "This size";
    const best = c.best && c.row && c.best !== c.row.size ? ` · you're ${c.best} ${c.standard ? "on a standard chart" : "in their chart"}` : "";
    const vsUsual = r.usual && r.usual.steps !== 0
      ? ` · ${Math.abs(r.usual.steps)} size${Math.abs(r.usual.steps) > 1 ? "s" : ""} ${r.usual.steps > 0 ? "bigger" : "smaller"} than you wear`
      : "";
    return { title, tone, sub: `${size}${vsUsual || best}`, cells };
  }

  if (r.model?.comparisons.length) {
    const cells = r.model.comparisons.filter((m) => m.zone !== "height").map((m) => ({
      zone: m.zone,
      word: Math.abs(m.diff) <= 1 ? "like photos" : m.diff > 0 ? "snugger" : "looser",
      tone: (Math.abs(m.diff) <= 1 ? "accent" : "warn") as Tone,
    }));
    const tight = cells.some((x) => x.word === "snugger");
    return { title: tight ? "Snugger than in the photos." : "Like in the photos.", tone: tight ? "warn" : "accent", sub: r.model.size ? `Model wears ${r.model.size}` : undefined, cells };
  }

  if (r.usual) {
    const a = Math.abs(r.usual.steps);
    return { title: r.usual.title, tone: a === 0 ? "accent" : a === 1 ? "warn" : "alert", sub: `Size ${r.usual.item}`, cells: [] };
  }
  if (r.chart?.tag) {
    const haveYou = (r.estimated?.length ?? 0) < 3 || !!r.usual;
    return { title: `Size ${r.chart.tag}.`, tone: "muted", sub: haveYou ? "We couldn't match this size to a size chart." : "Add your size or measurements at the top to compare.", cells: [] };
  }
  return { title: "No sizes found.", tone: "muted", sub: "Add measurements under Edit.", cells: [] };
}

/** A one- or two-word answer for lists (wishlist, saved pieces). */
export function shortAnswer(r: FitReport): { word: string; tone: Tone } {
  const h = reportTitle(r);
  const map: Record<string, string> = {
    "Likely fits.": "Fits", "Should fit.": "Fits", "May be tight.": "Tight", "Too small.": "Too small",
    "Likely too small.": "Too small", "Likely loose.": "Loose", "Close fit.": "Close", "Your usual size.": "Your size",
    "Like in the photos.": "Like photos", "Snugger than in the photos.": "Snug", "No sizes found.": "No sizes",
  };
  if (map[h.title]) return { word: map[h.title], tone: h.tone };
  if (r.usual && r.usual.steps !== 0) {
    const n = Math.abs(r.usual.steps);
    return { word: `${n} size${n > 1 ? "s" : ""} ${r.usual.steps > 0 ? "up" : "down"}`, tone: h.tone };
  }
  return { word: h.title.replace(/\.$/, ""), tone: h.tone };
}
