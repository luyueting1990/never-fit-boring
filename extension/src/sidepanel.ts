// Side panel: reads the listing on the current tab, extracts measurements with the
// same rule-based extractor as the web app, and shows the same fit report.

import {
  Category, FitPreference, GarmentInput, GIRTH_FIELDS, GirthField, LINEAR_FIELDS, LinearField,
  ProfileInput, Stretch, Unit, fmt, normalizeGarment, normalizeProfile,
} from "../../src/lib/measure";
import { fitReport, reportTitle, shortAnswer } from "../../src/lib/fit";
import { extractFromText, guessCategory } from "../../src/lib/extract";
import { SIZE_OPTIONS, SizeSystem, usualToLetter } from "../../src/lib/sizechart";
import { newId, type SavedPiece } from "../../src/lib/saved";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let profile: ProfileInput = { unit: "in", preference: "regular" };
let garment: GarmentInput = { category: "top", stretch: "none", unit: "in", girth: {}, linear: {} };
let page: { url?: string; title?: string; image?: string } = {};
let wishlist: SavedPiece[] = [];

const CATEGORIES: Category[] = ["top", "dress", "outerwear", "pants", "skirt"];
const STRETCHES: Stretch[] = ["none", "slight", "moderate", "high"];
const PREFS: FitPreference[] = ["fitted", "regular", "relaxed"];
const GL: Record<GirthField, string> = { chest: "Chest / P2P", waist: "Waist", hips: "Hips" };
const LL: Record<LinearField, string> = { length: "Length", shoulder: "Shoulder", sleeve: "Sleeve", inseam: "Inseam", rise: "Rise" };

const num = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? undefined : Number(s));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function chips<T extends string>(el: HTMLElement, options: readonly T[], value: T, on: (v: T) => void, labels?: Partial<Record<T, string>>) {
  el.innerHTML = "";
  for (const o of options) {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = labels?.[o] ?? o;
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

function heightInput() {
  const save = (v?: number) => { profile.height = v; saveProfile(); renderReport(); };
  if (profile.unit === "cm") return numInput("Height", "cm", profile.height, save);
  const wrap = document.createElement("div");
  wrap.innerHTML = `<label>Height</label>`;
  const row = document.createElement("div");
  row.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:8px";
  const h = profile.height;
  let ft = h !== undefined ? Math.floor(h / 12) : undefined;
  let inch = h !== undefined ? Math.round((h - (ft ?? 0) * 12) * 10) / 10 : undefined;
  const mk = (val: number | undefined, unit: string, on: (v?: number) => void) => {
    const l = document.createElement("label");
    l.style.cssText = "display:flex;align-items:baseline;gap:4px";
    const i = document.createElement("input");
    i.className = "field"; i.inputMode = "decimal"; i.value = val === undefined ? "" : String(val);
    i.setAttribute("aria-label", `Height ${unit}`);
    i.oninput = () => on(num(i.value));
    l.append(i, Object.assign(document.createElement("span"), { textContent: unit, className: "muted small" }));
    return l;
  };
  const push = () => save(ft === undefined && inch === undefined ? undefined : (ft ?? 0) * 12 + (inch ?? 0));
  row.append(mk(ft, "ft", (v) => { ft = v; push(); }), mk(inch, "in", (v) => { inch = v; push(); }));
  wrap.appendChild(row);
  return wrap;
}

function saveProfile() {
  chrome.storage.local.set({ profile });
}

const SYSTEMS: SizeSystem[] = ["Letter", "US", "UK", "IT", "EU"];
const usualLabel = () => profile.usualValue
  ? ((profile.usualSystem ?? "Letter") === "Letter" ? profile.usualValue : `${profile.usualSystem} ${profile.usualValue}`)
  : profile.usualSize;

function profileSummary() {
  const body = [profile.bust, profile.waist, profile.hips].filter(Boolean).join(" · ");
  const bits = [body ? `${body} ${profile.unit}` : null, usualLabel() ? `usually ${usualLabel()}` : null].filter(Boolean);
  return bits.length ? bits.join(" · ") + " · edit" : "Add your size";
}

let profileInit = false;
function renderProfile() {
  $("p-summary").textContent = profileSummary();
  const sys: SizeSystem = profile.usualSystem ?? "Letter";
  chips($("p-sys"), SYSTEMS, sys, (v) => {
    profile.usualSystem = v; profile.usualValue = undefined; profile.usualSize = undefined; saveProfile(); renderProfile(); renderReport();
  }, { Letter: "XS–XXL" });
  chips($("p-size"), SIZE_OPTIONS[sys], profile.usualValue ?? (sys === "Letter" ? profile.usualSize ?? "" : ""), (v) => {
    const same = (profile.usualValue ?? profile.usualSize) === v;
    profile.usualSystem = sys;
    profile.usualValue = same ? undefined : v;
    profile.usualSize = same ? undefined : usualToLetter(sys, v);
    saveProfile(); renderProfile(); renderReport();
  });
  chips($("p-unit"), ["in", "cm"] as const, profile.unit, (unit) => { profile.unit = unit; saveProfile(); renderProfile(); renderReport(); });
  chips($("p-pref"), PREFS, profile.preference, (preference) => { profile.preference = preference; saveProfile(); renderProfile(); renderReport(); });
  const grid = $("p-fields");
  grid.innerHTML = "";
  for (const [k, label] of [["bust", "Bust"], ["waist", "Waist"], ["hips", "Hips"]] as const) {
    grid.appendChild(numInput(label, profile.unit, profile[k], (v) => {
      profile[k] = v; saveProfile(); $("p-summary").textContent = profileSummary(); renderReport();
    }));
  }
  grid.appendChild(heightInput());
  if (!profileInit) {
    profileInit = true;
    $("profile").toggleAttribute("open", !(profile.bust || profile.waist || profile.hips || profile.usualSize));
  }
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
  const head = reportTitle(r);
  const needYou = !(profile.bust || profile.waist || profile.hips || profile.usualSize);
  const cls = (t: string) => (t === "accent" ? "ok" : t === "alert" ? "bad" : t === "warn" ? "warnc" : "muted");
  const details: string[] = [];
  for (const l of r.chart?.lines ?? []) details.push(`<li><b>${l.zone}</b>: you ${fmt(l.you, u)}, size fits ${fmt(l.range[0], u)}–${fmt(l.range[1], u)}</li>`);
  for (const c of r.model?.comparisons ?? []) details.push(`<li><b>${c.zone}</b>: ${esc(c.note)}</li>`);
  for (const f of r.favorite) details.push(`<li><b>${f.field}</b>: ${esc(f.note)}</li>`);
  for (const z of r.zones) if (z.garment !== undefined && z.body !== undefined) details.push(`<li><b>${z.zone}</b>: garment ${fmt(z.garment, u)} around, you ${fmt(z.body, u)}</li>`);
  for (const x of r.unknowns) details.push(`<li>${esc(x)}</li>`);
  $("report").innerHTML = needYou
    ? `<div class="verdict"><div class="headline">Add your size first.</div></div><div class="sub">Open <b>You</b> at the top.</div>`
    : `<div class="verdict"><div class="headline ${cls(head.tone)}">${esc(head.title)}</div></div>
    ${head.sub ? `<div class="sub">${esc(head.sub)}</div>` : ""}
    ${head.cells.length ? `<div class="zones">${head.cells.map((c) => `<div class="zone"><div class="z">${c.zone}</div><div class="b ${cls(c.tone)}">${c.word}</div></div>`).join("")}</div>` : ""}
    ${details.length ? `<details class="more"><summary>Details</summary><ul>${details.join("")}</ul></details>` : ""}`;
  if (page.url) {
    const saved = wishlist.some((w) => w.url === page.url);
    const b = document.createElement("button");
    b.className = "btn ghost";
    b.textContent = saved ? "♥ In your wishlist" : "♡ Add to wishlist";
    b.onclick = () => (saved ? removeWish(wishlist.find((w) => w.url === page.url)!.id) : addWish());
    $("report").appendChild(b);
  }
}

// ---------- Wishlist (saved in Chrome; same shape as the website's saved pieces) ----------
function storeWishlist() { chrome.storage.local.set({ wishlist }); }

function addWish() {
  const report = fitReport(normalizeGarment(garment), normalizeProfile(profile));
  wishlist = [{ id: newId(), title: page.title || "Untitled item", url: page.url, image: page.image, savedAt: new Date().toISOString(), garment, report, fitsMe: false }, ...wishlist];
  storeWishlist(); renderReport(); renderWishlist();
}
function removeWish(id: string) {
  wishlist = wishlist.filter((w) => w.id !== id);
  storeWishlist(); renderReport(); renderWishlist();
}

function renderWishlist() {
  $("tab-wish").textContent = wishlist.length ? `Wishlist (${wishlist.length})` : "Wishlist";
  const box = $("wish-view");
  if (!wishlist.length) {
    box.innerHTML = `<div class="empty">Nothing saved yet. On an item you like, tap <b>♡ Add to wishlist</b>.</div>`;
    return;
  }
  const cls = (t: string) => (t === "accent" ? "ok" : t === "alert" ? "bad" : t === "warn" ? "warnc" : "");
  box.innerHTML = wishlist.map((w) => {
    // Re-check with today's profile so the answer stays current.
    const a = shortAnswer(fitReport(normalizeGarment(w.garment), normalizeProfile(profile)));
    const host = w.url ? new URL(w.url).hostname.replace(/^www\./, "") : "";
    const pic = w.image ? `<img src="${esc(w.image)}" alt="" loading="lazy">` : `<div class="noimg"></div>`;
    return `<div class="wish" data-id="${w.id}">
      <a class="thumb" data-open="${esc(w.url ?? "")}" aria-label="Open ${esc(w.title)}">${pic}</a>
      <div class="info">
        <a class="name" data-open="${esc(w.url ?? "")}">${esc(w.title)}</a>
        <div class="ans ${cls(a.tone)}">${esc(a.word)}</div>
        <div class="row"><span>${esc(host)}</span><button class="rm" data-rm="${w.id}" aria-label="Remove ${esc(w.title)}">Remove</button></div>
      </div>
    </div>`;
  }).join("");
  box.querySelectorAll<HTMLElement>("[data-open]").forEach((a) => a.onclick = () => { if (a.dataset.open) chrome.tabs.create({ url: a.dataset.open }); });
  box.querySelectorAll<HTMLElement>("[data-rm]").forEach((b) => b.onclick = () => removeWish(b.dataset.rm!));
}

function showView(v: "check" | "wish") {
  $("main").hidden = v !== "check";
  $("wish-view").hidden = v !== "wish";
  $("tab-check").setAttribute("aria-pressed", String(v === "check"));
  $("tab-wish").setAttribute("aria-pressed", String(v === "wish"));
}
$("tab-check").onclick = () => showView("check");
$("tab-wish").onclick = () => { renderWishlist(); showView("wish"); };

let winId: number | undefined;
async function myWindowId(): Promise<number> {
  if (winId === undefined) winId = (await chrome.windows.getCurrent()).id;
  return winId!;
}

async function readPage() {
  const status = $("status");
  status.textContent = "Reading this page…";
  try {
    // Only the tab in THIS panel's window — never a tab from another Chrome window.
    const [tab] = await chrome.tabs.query({ active: true, windowId: await myWindowId() });
    if (!tab?.id) throw new Error("no tab");
    page = { url: tab.url };
    garment = { ...garment, girth: {}, linear: {}, model: undefined, sizeChart: undefined, tagSize: undefined };
    // allFrames: eBay and others put the seller's description in an iframe.
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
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
        // Product photo: the page's share image, else the largest image on screen.
        const og = document.querySelector<HTMLMetaElement>('meta[property="og:image"], meta[name="twitter:image"]')?.content;
        const big = Array.from(document.images).filter((i) => i.naturalWidth >= 200).sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight)[0]?.currentSrc;
        const image = og ? new URL(og, location.href).href : big;
        return { image, text: sel && sel.length > 10 ? sel : `${body}\n${tables}\n${hidden}`.slice(0, 120000), selected: !!(sel && sel.length > 10), title: document.title };
      },
    });
    type R = { text: string; selected: boolean; title: string; image?: string };
    const top = results.find((r) => r.frameId === 0)?.result as R | undefined;
    if (!top) throw new Error("no page");
    const frames = results.filter((r) => r.frameId !== 0).map((r) => (r.result as R | undefined)?.text ?? "").filter((t) => t.trim().length > 20);
    // The page title goes first: sizes like "XXS" often appear only there.
    const { selected, image } = top;
    const title = top.title;
    const text = top.selected ? top.text : [title, top.text, ...frames].join("\n");
    // Many shops (Shopify) give the share photo as http://; the same file is served over https.
    const img = image?.replace(/^http:\/\//, "https://");
    page.image = img && /^https:\/\//.test(img) ? img : undefined;
    // Fill in the photo for a wishlist item saved before it had one.
    const w = wishlist.find((x) => x.url === page.url && !x.image);
    if (w && page.image) { w.image = page.image; storeWishlist(); renderWishlist(); }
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
    page.title = title.replace(/\s+[–|-]\s+[^–|-]+$/, "").trim() || title;
    status.innerHTML = e.found.length
      ? ""
      : "No sizes or measurements on this page. Highlight them on the page and open <b>Edit what we read → Re-read</b>, or type them in there.";
    void selected;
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
chrome.tabs.onActivated.addListener(async (info) => {
  if (info.windowId === (await myWindowId()) && (await hasSiteAccess())) readPage();
});
chrome.tabs.onUpdated.addListener(async (_id, info, tab) => {
  if (info.status === "complete" && tab.active && tab.windowId === (await myWindowId()) && (await hasSiteAccess())) readPage();
});

chrome.runtime.onMessage.addListener((m) => { if (m?.type === "nfb:tab") readPage(); });

$("reread").onclick = readPage;

const THEMES = [["noir", "Noir"], ["archive", "Archive"], ["atelier", "Atelier"]] as const;
function renderThemes(current: string) {
  document.documentElement.dataset.theme = current;
  const box = $("themes");
  box.innerHTML = "";
  const sel = document.createElement("select");
  sel.setAttribute("aria-label", "Theme");
  for (const [id, label] of THEMES) sel.append(new Option(label, id, false, id === current));
  sel.onchange = () => { chrome.storage.local.set({ theme: sel.value }); renderThemes(sel.value); };
  box.appendChild(sel);
}
chrome.storage.local.get("theme").then(({ theme }) => renderThemes((theme as string) || "noir"));

chrome.storage.local.get(["profile", "wishlist"]).then(({ profile: p, wishlist: w }) => {
  if (p) profile = { ...profile, ...(p as ProfileInput) };
  if (Array.isArray(w)) wishlist = w as SavedPiece[];
  renderWishlist();
  renderProfile();
  renderGarment();
  renderReport();
  readPage();
});
