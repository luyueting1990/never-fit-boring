import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeGarment, normalizeProfile, toInches } from "../src/lib/measure";
import { fitReport, bandFor } from "../src/lib/fit";
import { extractFromText } from "../src/lib/extract";

const profile = normalizeProfile({ unit: "in", bust: 34, waist: 27, hips: 37, height: 64, preference: "regular" });

test("concept-doc example: non-stretch blouse, P2P 19 in, 34 in bust → 38 in chest, 4 in ease, relaxed", () => {
  const g = normalizeGarment({
    category: "top", stretch: "none", unit: "in",
    girth: { chest: { value: 19, kind: "flat" } }, linear: {},
  });
  assert.equal(g.girth.chest, 38);
  const r = fitReport(g, profile);
  const chest = r.zones.find((z) => z.zone === "chest")!;
  assert.equal(chest.ease, 4);
  assert.equal(chest.band, "relaxed");
  assert.equal(r.verdict, "likely-fits");
  assert.ok(r.unknowns.some((u) => u.includes("Shoulders and armholes")));
  assert.ok(r.unknowns.some((u) => u.includes("Length not given")));
  assert.notEqual(r.confidence, "high");
});

test("cm and circumference inputs normalize to inches", () => {
  const g = normalizeGarment({
    category: "pants", stretch: "none", unit: "cm",
    girth: { waist: { value: 76.2, kind: "circumference" }, hips: { value: 50.8, kind: "flat" } }, linear: {},
  });
  assert.ok(Math.abs(g.girth.waist! - 30) < 1e-9);
  assert.ok(Math.abs(g.girth.hips! - 40) < 1e-9);
  assert.ok(Math.abs(toInches(2.54, "cm") - 1) < 1e-9);
});

test("too small without stretch", () => {
  const g = normalizeGarment({ category: "top", stretch: "none", unit: "in", girth: { chest: { value: 16, kind: "flat" } }, linear: {} });
  assert.equal(fitReport(g, profile).verdict, "likely-too-small");
});

test("negative ease covered by high stretch → stretch-fit, not too small", () => {
  const g = normalizeGarment({ category: "top", stretch: "high", unit: "in", girth: { chest: { value: 16, kind: "flat" } }, linear: {} });
  const r = fitReport(g, profile);
  assert.equal(r.zones[0].band, "stretch-fit");
  assert.equal(r.verdict, "likely-fits");
});

test("missing critical measurement → not enough info", () => {
  const g = normalizeGarment({ category: "pants", stretch: "none", unit: "in", girth: { hips: { value: 20, kind: "flat" } }, linear: {} });
  assert.equal(fitReport(g, profile).verdict, "not-enough-info");
});

test("very snug in non-stretch fabric → may be tight", () => {
  const g = normalizeGarment({ category: "skirt", stretch: "none", unit: "in", girth: { waist: { value: 27.25, kind: "circumference" } }, linear: {} });
  assert.equal(fitReport(g, profile).verdict, "may-be-tight");
});

test("outerwear reserves layering ease", () => {
  const g = normalizeGarment({ category: "outerwear", stretch: "none", unit: "in", girth: { chest: { value: 19, kind: "flat" } }, linear: {} });
  const chest = fitReport(g, profile).zones[0];
  assert.equal(chest.ease, 2);
  assert.equal(chest.band, "fitted");
});

test("favorite garment comparison", () => {
  const p = normalizeProfile({
    unit: "in", bust: 34, preference: "regular",
    favorite: { category: "top", stretch: "none", unit: "in", girth: { chest: { value: 19.5, kind: "flat" } }, linear: { length: 24, shoulder: 15 } },
  });
  const g = normalizeGarment({ category: "top", stretch: "none", unit: "in", girth: { chest: { value: 19, kind: "flat" } }, linear: { length: 26, shoulder: 15.25 } });
  const r = fitReport(g, p);
  const len = r.favorite.find((f) => f.field === "length")!;
  assert.equal(len.diff, 2);
  assert.ok(r.favorite.find((f) => f.field === "shoulder")!.note.includes("same"));
  assert.ok(!r.unknowns.some((u) => u.startsWith("Shoulders")));
});

test("bands", () => {
  assert.equal(bandFor("chest", 0.5, 38, "none"), "very-snug");
  assert.equal(bandFor("chest", 2, 38, "none"), "fitted");
  assert.equal(bandFor("chest", 7, 38, "none"), "oversized");
});

test("extract: typical vintage listing", () => {
  const e = extractFromText(`Gorgeous 80s silk blouse. Measurements (laid flat):
    P2P: 19"  Length: 25"  Sleeve length: 23"  Shoulder 15.5in
    100% silk, no stretch.`);
  assert.equal(e.unit, "in");
  assert.deepEqual(e.girth.chest, { value: 19, kind: "flat" });
  assert.equal(e.linear.length, 25);
  assert.equal(e.linear.sleeve, 23);
  assert.equal(e.linear.shoulder, 15.5);
  assert.equal(e.stretch, "none");
  assert.equal(e.material, "100% silk");
});

test("extract: cm jeans, waist guessed flat vs around", () => {
  const e = extractFromText("Levi's 501. Waist 38cm, hips 48 cm, rise 28cm, inseam 76cm. 100% cotton");
  assert.equal(e.unit, "cm");
  assert.deepEqual(e.girth.waist, { value: 38, kind: "flat" });
  assert.deepEqual(e.girth.hips, { value: 48, kind: "flat" });
  assert.equal(e.linear.rise, 28);
  assert.equal(e.linear.inseam, 76);
  const e2 = extractFromText("waist 28 inches around, 98% cotton 2% elastane");
  assert.deepEqual(e2.girth.waist, { value: 28, kind: "circumference" });
  assert.equal(e2.stretch, "moderate");
});

import { htmlToListingText, shopifyJsonUrl } from "../src/lib/listingText";

test("listing html → text: JSON-LD, entities, scripts dropped", () => {
  const html = `<html><head><title>Old</title><meta property="og:title" content="70s Prairie Blouse &amp; Lace">
    <script type="application/ld+json">{"@type":"Product","description":"Pit to pit 19&quot; laid flat. Length 25\\"."}</script>
    <script>var x = "waist 99";</script><style>.a{}</style></head>
    <body><p>100% cotton<br>no stretch</p></body></html>`;
  const r = htmlToListingText(html);
  assert.equal(r.title, "70s Prairie Blouse & Lace");
  assert.ok(r.text.includes('Pit to pit 19" laid flat'));
  assert.ok(!r.text.includes("waist 99"));
  const e = extractFromText(r.text);
  assert.deepEqual(e.girth.chest, { value: 19, kind: "flat" });
  assert.equal(e.stretch, "none");
});

test("shopify json url", () => {
  assert.equal(shopifyJsonUrl(new URL("https://shop.example.com/products/silk-top?variant=1")), "https://shop.example.com/products/silk-top.json");
  assert.equal(shopifyJsonUrl(new URL("https://www.etsy.com/listing/123/blouse")), null);
});
