import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeGarment, normalizeProfile, toInches } from "../src/lib/measure";
import { fitReport, bandFor, reportTitle } from "../src/lib/fit";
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

import { extractModel, splitModelText } from "../src/lib/extract";

test("model details: trio, height, size; not mistaken for garment chest", () => {
  const e = extractFromText(`Oversized linen shirt, 100% linen.
    Model is 5'9" with a 32-24-35 figure and is wearing size S.`);
  assert.equal(e.girth.chest, undefined);
  assert.equal(e.model?.height, 69);
  assert.equal(e.model?.bust, 32);
  assert.equal(e.model?.waist, 24);
  assert.equal(e.model?.hips, 35);
  assert.equal(e.model?.size, "S");
});

test("model details in cm, separate labels; garment measurements still read", () => {
  const e = extractFromText("Pit to pit 50 cm, length 65 cm. Our model is 175 cm tall, bust 84 cm, waist 64 cm, hips 92 cm. She wears a size M.");
  assert.deepEqual(e.girth.chest, { value: 50, kind: "flat" });
  assert.equal(e.linear.length, 65);
  assert.ok(Math.abs(e.model!.height! - 68.9) < 0.1);
  assert.ok(Math.abs(e.model!.bust! - 33.07) < 0.01);
  assert.equal(e.model?.size, "M");
  assert.equal(splitModelText("plain cotton top. no stretch").model, "");
  assert.equal(extractModel(""), undefined);
});

test("fit report compares with model when garment measurements are missing", () => {
  const e = extractFromText(`Silk slip dress. Model is 5'7", 32-25-35, wearing XS.`);
  const g = normalizeGarment({ category: "dress", stretch: "none", unit: "in", girth: e.girth, linear: e.linear, model: e.model });
  const r = fitReport(g, profile);
  assert.equal(r.verdict, "not-enough-info");
  assert.ok(r.headline.includes("compares you with the model"));
  const bust = r.model!.comparisons.find((c) => c.zone === "bust")!;
  assert.equal(bust.diff, 2);
  assert.ok(bust.note.includes("snugger"));
  assert.ok(r.model!.summary.includes("XS"));
});

import { guessCategory } from "../src/lib/extract";

test("guess garment type from title", () => {
  assert.equal(guessCategory("Vintage Levi's 501 jeans, high rise"), "pants");
  assert.equal(guessCategory("80s silk blouse with lace collar"), "top");
  assert.equal(guessCategory("Wool blazer, shirt not included"), "outerwear");
  assert.equal(guessCategory("Floral midi dress"), "dress");
  assert.equal(guessCategory("Mystery item"), undefined);
});

import { mergePieces } from "../src/lib/cloud";

test("merge local and account pieces", () => {
  const mk = (id: string, savedAt: string) => ({ id, savedAt, title: id, garment: { category: "top", stretch: "none", unit: "in", girth: {}, linear: {} }, report: {} as never, fitsMe: false }) as const;
  const { merged, toUpload } = mergePieces([mk("a", "2026-12-01"), mk("b", "2026-12-03")], [mk("b", "2026-12-03"), mk("c", "2026-12-02")] as never);
  assert.deepEqual(merged.map((p) => p.id), ["b", "c", "a"]);
  assert.deepEqual(toUpload.map((p) => p.id), ["a"]);
});

import { parseSizeChart, parseTagSize, compareToChart } from "../src/lib/sizechart";

const CHART_HTML = `<div><h3>Description</h3><p>It size 40</p>
<h3>Size guide</h3><span>Inches</span><span>Centimeters</span>
<table><tr><th>Size</th><th>Chest (in)</th><th>Waist (in)</th><th>Hip (in)</th><th>Length (in)</th></tr>
<tr><td>XS</td><td>32-34</td><td>24-26</td><td>34-36</td><td>26</td></tr>
<tr><td>S</td><td>34-36</td><td>26-28</td><td>36-38</td><td>26.5</td></tr>
<tr><td>M</td><td>36-38</td><td>28-30</td><td>38-40</td><td>27</td></tr>
<tr><td>L</td><td>38-40</td><td>30-32</td><td>40-42</td><td>27.5</td></tr></table>
<table><tr><th>Size</th><th>Chest (cm)</th><th>Waist (cm)</th><th>Hip (cm)</th><th>Length (cm)</th></tr>
<tr><td>XS</td><td>81-86</td><td>61-66</td><td>86-91</td><td>66</td></tr>
<tr><td>S</td><td>86-91</td><td>66-71</td><td>91-97</td><td>67.3</td></tr></table></div>`;

test("size chart + tag size from a shop page", () => {
  const { text } = htmlToListingText(CHART_HTML);
  const e = extractFromText(text);
  assert.equal(e.tagSize?.raw, "IT 40");
  assert.equal(e.tagSize?.letter, "S");
  assert.deepEqual(e.sizeChart?.rows.map((r) => r.size), ["XS", "S", "M", "L"]);
  assert.deepEqual(e.sizeChart?.rows[1].chest, [34, 36]); // inch table preferred
  assert.equal(e.girth.chest, undefined); // chart numbers are not garment measurements
  assert.equal(e.linear.length, undefined);
  const g = normalizeGarment({ category: "top", stretch: "none", unit: "in", girth: e.girth, linear: e.linear, sizeChart: e.sizeChart, tagSize: e.tagSize });
  const r = fitReport(g, profile); // 34 / 27 / 37
  assert.ok(r.headline.includes("size chart"));
  assert.equal(r.chart?.lines.length, 3);
  assert.ok(r.chart!.lines.every((l) => l.tone === "in"));
  assert.ok(r.chart!.summary.includes("IT 40 (about S)"));
});

test("tag sizes and cm chart", () => {
  assert.equal(parseTagSize("tagged size m, fits small")?.value, "M");
  assert.equal(parseTagSize("size: uk 10")?.letter, "M");
  assert.equal(parseTagSize("no sizing here"), undefined);
  const c = parseSizeChart("size | bust (cm) | waist (cm)\nS | 86-91 | 66-71\nM | 91-97 | 71-76");
  assert.ok(Math.abs(c!.rows[0].chest![0] - 33.86) < 0.01);
  const cmp = compareToChart({ chest: 40, waist: 30 }, parseSizeChart("size | chest | waist\nS | 34-36 | 26-28\nM | 36-38 | 28-30")!, parseTagSize("size S"));
  assert.ok(cmp.lines.find((l) => l.zone === "chest")!.tone === "small");
  assert.ok(cmp.summary.includes("too small"));
});

test("size chart with div-wrapped cells (Shopify theme markup)", () => {
  const html = `<p>It size 40</p><table><tr><th><div>Size</div></th><th><div>Chest (in)</div></th><th><div>Waist (in)</div></th><th><div>Hip (in)</div></th></tr>
    <tr><td><div><span>XS</span></div></td><td><div>32-34</div></td><td><div>24-26</div></td><td><div>34-36</div></td></tr>
    <tr><td><div>S</div></td><td><div>34-36</div></td><td><div>26-28</div></td><td><div>36-38</div></td></tr>
    <tr><td>NA</td><td>NA</td><td>NA</td><td>NA</td></tr></table>`;
  const e = extractFromText(htmlToListingText(html).text);
  assert.deepEqual(e.sizeChart?.rows.map((r) => r.size), ["XS", "S"]);
  assert.equal(e.tagSize?.letter, "S");
});

test("size chart: loose size names the better size", () => {
  const chart = parseSizeChart("size | chest | waist | hip\nXS | 32-34 | 24-26 | 34-36\nS | 34-36 | 26-28 | 36-38\nM | 36-38 | 28-30 | 38-40")!;
  const cmp = compareToChart({ chest: 32, waist: 24 }, chart, parseTagSize("it size 40"));
  assert.ok(cmp.summary.includes("loose"), cmp.summary);
  assert.ok(cmp.summary.includes("puts you in XS"), cmp.summary);
});

import { compareUsualSize } from "../src/lib/sizechart";

test("usual size vs item size", () => {
  assert.equal(compareUsualSize("S", parseTagSize("it size 40"))?.title, "Your usual size.");
  assert.equal(compareUsualSize("M", parseTagSize("it size 40"))?.title, "One size smaller than you wear.");
  assert.equal(compareUsualSize("XS", parseTagSize("size L"))?.steps, 3);
  assert.equal(compareUsualSize(undefined, parseTagSize("size L")), undefined);
  const r = fitReport(normalizeGarment({ category: "top", stretch: "none", unit: "in", girth: {}, linear: {}, tagSize: parseTagSize("it size 40") }), normalizeProfile({ unit: "in", preference: "regular", usualSize: "S" }));
  assert.equal(r.usual?.title, "Your usual size.");
});

test("usual size fills in missing body measurements", () => {
  const g = normalizeGarment({ category: "top", stretch: "none", unit: "in", girth: { chest: { value: 19, kind: "flat" } }, linear: {} });
  const r = fitReport(g, normalizeProfile({ unit: "in", preference: "regular", usualSize: "S" }));
  assert.equal(r.verdict, "likely-fits"); // 38 garment vs ~33.5 estimated bust
  assert.deepEqual(r.estimated, ["chest", "waist", "hips"]);
  assert.ok(r.unknowns[0].includes("estimated from your usual size (S)"));
  const r2 = fitReport(g, normalizeProfile({ unit: "in", preference: "regular", usualSize: "S", bust: 40 }));
  assert.equal(r2.zones[0].body, 40); // real measurement wins
});

test("sizes in eBay-style titles", () => {
  assert.equal(parseTagSize("vtg 50s davidsons yellow sheer chiffon crepe wiggle bow blouson dress xxs tiny")?.value, "XXS");
  assert.equal(parseTagSize("item specifics\nsize\nxs\nbrand\nunbranded")?.value, "XS");
  assert.equal(parseTagSize("cute top, fits like a medium")?.value, "M");
  assert.equal(parseTagSize("silk blouse, excellent condition"), undefined);
});

test("size label only (eBay 'Size: S') → compare with a standard chart", () => {
  const e = extractFromText("Skater Dress | eBay\nCondition: New with tags\nSize: S\nQuantity: 1");
  assert.equal(e.tagSize?.value, "S");
  const g = normalizeGarment({ category: "dress", stretch: "none", unit: "in", girth: e.girth, linear: e.linear, tagSize: e.tagSize });
  const r = fitReport(g, normalizeProfile({ unit: "in", preference: "regular", bust: 32, waist: 24 }));
  assert.equal(r.chart?.standard, true);
  assert.equal(r.chart?.best, "XS");
  assert.ok(r.unknowns.some((u) => u.includes("standard modern size chart")));
});

test("bare US number size (thredUP 'Size 16')", () => {
  const t = parseTagSize("adrianna papell\nsize 16 cocktail dress");
  assert.equal(t?.system, "US");
  assert.equal(t?.letter, "XXL");
  const g = normalizeGarment({ category: "dress", stretch: "none", unit: "in", girth: {}, linear: {}, tagSize: t });
  const r = fitReport(g, normalizeProfile({ unit: "in", preference: "regular", bust: 32, waist: 24, usualSize: "XS" }));
  const h = reportTitle(r);
  assert.equal(h.title, "Likely loose.");
  assert.ok(h.sub!.includes("5 sizes bigger than you wear"), h.sub);
  assert.equal(parseTagSize("size 40")?.letter, undefined); // not a US size
});
