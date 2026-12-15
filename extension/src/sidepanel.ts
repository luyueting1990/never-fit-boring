// Side panel: reads the listing on the current tab, extracts measurements with the
// same rule-based extractor as the web app, and shows the same fit report.

import {
  Category, FitPreference, GarmentInput, GIRTH_FIELDS, GirthField, LINEAR_FIELDS, LinearField,
  ProfileInput, Stretch, Unit, fmt, normalizeGarment, normalizeProfile,
} from "../../src/lib/measure";
import { fitReport } from "../../src/lib/fit";
import { extractFromText, guessCategory } from "../../src/lib/extract";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let profile: ProfileInput = { unit: "in", preference: "regular" };
let garment: GarmentInput = { category: "top", stretch: "none", unit: "in", girth: {}, linear: {} };

const CATEGORIES: Category[] = ["top", "dress", "outerwear", "pants", "skirt"];
const STRETCHES: Stretch[] = ["none", "slight", "moderate", "high"];
const PREFS: FitPreference[] = ["fitted", "regular", "relaxed"];
const GL: Record<GirthField, string> = { chest: "Chest / P2P", waist: "Waist", hips: "Hips" };
const LL: Record<LinearField, string> = { length: "Length", shoulder: "Shoulder", sleeve: "Sleeve", inseam: "Inseam", rise: "Rise" };

const num = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? undefined : Number(s));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function chips<T extends string>(el: HTMLElement, options: readonly T[], value: T, on: (v: T) => void) {
  el.innerHTML = "";
  for (const o of options) {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = o;
    b.setAttribute("aria-pressed", String(o === value));
    b.onclick = () => { on(o); };
    el.appendChild(b);
  }
}

function numInput(label: string, unit: Unit, value: number | undefined, on: (v?: number) => void) {
  const wrap = document.createElement("label");
  wrap.innerHTML = `${esc(label)} <span class="muted">(${unit})</span>`;
  const i = document.createElement("input");
  i.className = "field";
  i.inputMode = "decimal";
  i.value = value === undefined ? "" : String(value);
  i.oninput = () => on(num(i.value));
  wrap.appendChild(i);
  return wrap;
}

function saveProfile() {
  chrome.storage.local.set({ profile });
}

function renderProfile() {
  chips($("p-unit"), ["in", "cm"] as const, profile.unit, (unit) => { profile.unit = unit; saveProfile(); renderProfile(); renderReport(); });
  chips($("p-pref"), PREFS, profile.preference, (preference) => { profile.preference = preference; saveProfile(); renderProfile(); renderReport(); });
  const grid = $("p-fields");
  grid.innerHTML = "";
  for (const [k, label] of [["bust", "Bust"], ["waist", "Waist"], ["hips", "Hips"], ["height", "Height"]] as const) {
    grid.appendChild(numInput(label, profile.unit, profile[k], (v) => { profile[k] = v; saveProfile(); renderReport(); }));
  }
  const has = profile.bust || profile.waist || profile.hips;
  $("profile").toggleAttribute("open", !has);
}

function renderGarment() {
  chips($("g-cat"), CATEGORIES, garment.category, (category) => { garment.category = category; renderGarment(); renderReport(); });
  chips($("g-stretch"), STRETCHES, garment.stretch, (stretch) => { garment.stretch = stretch; renderGarment(); renderReport(); });
  chips($("g-unit"), ["in", "cm"] as const, garment.unit, (unit) => { garment.unit = unit; renderGarment(); renderReport(); });
  const box = $("g-fields");
  box.innerHTML = "";
  for (const f of GIRTH_FIELDS) {
    const row = document.createElement("div");
    row.className = "girth";
    const m = garment.girth[f];
    row.appendChild(numInput(GL[f], garment.unit, m?.value, (v) => {
      if (v === undefined) delete garment.girth[f];
      else garment.girth[f] = { value: v, kind: garment.girth[f]?.kind ?? "flat" };
      renderReport();
    }));
    const k = document.createElement("div");
    k.className = "chips";
    chips(k, ["flat", "around"] as const, m?.kind === "circumference" ? "around" : "flat", (v) => {
      const cur = garment.girth[f];
      if (cur) { cur.kind = v === "around" ? "circumference" : "flat"; renderGarment(); renderReport(); }
    });
    row.appendChild(k);
    box.appendChild(row);
  }
  const lin = document.createElement("div");
  lin.className = "grid";
  for (const f of LINEAR_FIELDS) {
    lin.appendChild(numInput(LL[f], garment.unit, garment.linear[f], (v) => {
      if (v === undefined) delete garment.linear[f]; else garment.linear[f] = v;
      renderReport();
    }));
  }
  box.appendChild(lin);
}

function renderReport() {
  const r = fitReport(normalizeGarment(garment), normalizeProfile(profile));
  const u = profile.unit;
  const T: Record<string, string> = { "likely-fits": "Likely fits.", "may-be-tight": "May be tight.", "likely-too-small": "Likely too small.", "not-enough-info": "Not enough to go on." };
  const W: Record<string, string> = { "too-small": "too small", "stretch-fit": "stretch fit", "very-snug": "very snug", fitted: "fitted", relaxed: "relaxed", oversized: "loose" };
  const ease = (x: number) => `${x >= 0 ? "+" : "−"}${Math.round(Math.abs(u === "cm" ? x * 2.54 : x) * 10) / 10}${u === "in" ? "″" : " cm"}`;
  $("report").innerHTML = `
    <div class="verdict v-${r.verdict}">
      <div class="headline">${r.verdict === "not-enough-info" && r.chart?.lines.length ? "Compared with the size chart." : r.verdict === "not-enough-info" && r.model?.comparisons.length ? "Compared with the model." : T[r.verdict]}</div>
      <div class="sub">${esc(r.headline)}</div>
      <div class="small muted">${r.preferenceNote ? esc(r.preferenceNote) + " " : ""}Confidence: ${r.confidence}.</div>
    </div>
    ${r.chart ? `<h3>Shop size chart${r.chart.tag ? " · item is " + esc(r.chart.tag) : ""}</h3>
      <div class="sub">${esc(r.chart.summary)}</div>
      <ul>${r.chart.lines.map((l) => `<li><b>${l.zone}</b>: you ${fmt(l.you, u)}, size fits ${fmt(l.range[0], u)}–${fmt(l.range[1], u)} — ${esc(l.note)}</li>`).join("")}</ul>` : ""}
    ${r.model ? `<h3>You vs the model${r.model.size ? " · wearing " + esc(r.model.size) : ""}</h3>
      <div class="sub">${esc(r.model.summary)}</div>
      <ul>${r.model.comparisons.map((c) => `<li><b>${c.zone}</b>: you ${fmt(c.you, u)}, model ${fmt(c.model, u)} — ${esc(c.note)}</li>`).join("")}</ul>` : ""}
    <div class="zones" ${r.zones.some((z) => z.ease !== undefined) || !(r.chart || r.model) ? "" : "hidden"}>${r.zones.map((z) => `
      <div class="zone"><div class="z">${z.zone}</div>
        <div class="n">${z.ease === undefined ? "—" : ease(z.ease)}</div>
        <div class="b ${z.band ? "b-" + z.band : ""}">${z.band ? W[z.band] : "not listed"}</div>
        ${z.garment !== undefined && z.body !== undefined ? `<div class="small muted">${fmt(z.garment, u)} vs ${fmt(z.body, u)}</div>` : ""}
      </div>`).join("")}</div>
    <h3>Not confirmed</h3>
    <ul>${r.unknowns.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
}

async function readPage() {
  const status = $("status");
  status.textContent = "Reading this page…";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("no tab");
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const sel = window.getSelection()?.toString().trim();
        // Size-guide tables are often inside closed accordions, so read every table's cells directly.
        const tables = Array.from(document.querySelectorAll("table"))
          .map((tb) => Array.from(tb.querySelectorAll("tr"))
            .map((tr) => Array.from(tr.querySelectorAll("th,td")).map((c) => (c.textContent || "").trim()).join(" | "))
            .join("\n"))
          .join("\n");
        const body = document.body.innerText.replace(/[^\S\n]*\t[^\S\n]*/g, " | ");
        // Closed accordions (Description, Size guide…) are missing from innerText, so also read the raw text,
        // with line breaks kept at block elements so phrases like "It size 40" stay on their own line.
        const clone = document.body.cloneNode(true) as HTMLElement;
        clone.querySelectorAll("script,style,noscript,svg,template,table").forEach((n) => n.remove());
        clone.querySelectorAll("p,div,li,h1,h2,h3,h4,h5,h6,br,section,details,summary,dd,dt").forEach((n) => n.append("\n"));
        const hidden = (clone.textContent || "").replace(/[^\S\n]+/g, " ").replace(/\n\s*\n+/g, "\n");
        return { text: sel && sel.length > 10 ? sel : `${body}\n${tables}\n${hidden}`.slice(0, 120000), selected: !!(sel && sel.length > 10), title: document.title };
      },
    });
    const { text, selected, title } = res.result as { text: string; selected: boolean; title: string };
    const e = extractFromText(text);
    const guessed = guessCategory(`${title}\n${text.slice(0, 400)}`);
    if (guessed) garment.category = guessed;
    garment = {
      category: garment.category,
      stretch: e.stretch ?? "none",
      unit: e.unit ?? "in",
      material: e.material,
      girth: e.girth,
      linear: e.linear,
      model: e.model,
      sizeChart: e.sizeChart,
      tagSize: e.tagSize,
    };
    $("page-title").textContent = title;
    status.innerHTML = e.found.length
      ? `Found${selected ? " in your selection" : ""}: ${esc(e.found.join(" · "))}. <b>Check them below.</b>`
      : "No measurements found. Highlight the measurements on the page and click Re-read, or type them below.";
    renderGarment();
    renderReport();
    $("report").hidden = false;
  } catch {
    $("report").hidden = true;
    $("page-title").textContent = "";
    if (!(await hasSiteAccess())) {
      status.innerHTML = "To check fit on shop pages, allow the plugin to read the page you're looking at.";
      $("allow").hidden = false;
    } else {
      status.textContent = "Can't read this page (Chrome's own pages and the Web Store are off-limits). Open a clothing item.";
    }
  }
}

const SITES = { origins: ["https://*/*", "http://*/*"] };
const hasSiteAccess = () => chrome.permissions.contains(SITES);

$("allow").onclick = async () => {
  // Must run straight from the click so Chrome shows its permission prompt.
  const ok = await chrome.permissions.request(SITES);
  if (ok) { $("allow").hidden = true; readPage(); }
};

// With access granted, follow the shopper: re-read when they switch tabs or a page finishes loading.
chrome.tabs.onActivated.addListener(async () => { if (await hasSiteAccess()) readPage(); });
chrome.tabs.onUpdated.addListener(async (_id, info, tab) => {
  if (info.status === "complete" && tab.active && (await hasSiteAccess())) readPage();
});

chrome.runtime.onMessage.addListener((m) => { if (m?.type === "nfb:tab") readPage(); });

$("reread").onclick = readPage;

const THEMES = [["noir", "Noir"], ["archive", "Archive"], ["atelier", "Atelier"]] as const;
function renderThemes(current: string) {
  document.documentElement.dataset.theme = current;
  const box = $("themes");
  box.innerHTML = "";
  for (const [id, label] of THEMES) {
    const b = document.createElement("button");
    b.textContent = label;
    b.setAttribute("aria-pressed", String(id === current));
    b.onclick = () => { chrome.storage.local.set({ theme: id }); renderThemes(id); };
    box.appendChild(b);
  }
}
chrome.storage.local.get("theme").then(({ theme }) => renderThemes((theme as string) || "noir"));

chrome.storage.local.get("profile").then(({ profile: p }) => {
  if (p) profile = { ...profile, ...p };
  renderProfile();
  renderGarment();
  renderReport();
  readPage();
});
