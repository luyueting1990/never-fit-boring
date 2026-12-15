"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Category, FitPreference, GarmentInput, GIRTH_FIELDS, GirthField, GirthKind, LINEAR_FIELDS, LinearField,
  ProfileInput, Stretch, Unit, fmt, fromInches, normalizeGarment, normalizeProfile, round,
} from "@/lib/measure";
import { fitReport, reportTitle } from "@/lib/fit";
import { applyExtracted, extractFromText, guessCategory } from "@/lib/extract";
import { SIZE_OPTIONS, SizeSystem, usualToLetter } from "@/lib/sizechart";
import { SavedPiece, loadSaved, newId, referenceFor, storeSaved, titleFrom } from "@/lib/saved";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { deletePieceCloud, loadCloud, mergePieces, saveProfileCloud, upsertPiecesCloud } from "@/lib/cloud";
import Account from "@/components/Account";

const PROFILE_KEY = "nfb.profile.v1";
const THEME_KEY = "nfb.theme";

export const THEMES = [
  { id: "noir", label: "Noir" },
  { id: "archive", label: "Archive" },
  { id: "atelier", label: "Atelier" },
] as const;
type ThemeId = (typeof THEMES)[number]["id"];

const emptyProfile: ProfileInput = { unit: "in", preference: "regular" };
const emptyGarment: GarmentInput = { category: "top", stretch: "none", unit: "in", girth: {}, linear: {} };

const GIRTH_LABEL: Record<GirthField, string> = { chest: "Chest / pit to pit", waist: "Waist", hips: "Hips" };
const LINEAR_LABEL: Record<LinearField, string> = {
  length: "Length", shoulder: "Shoulder", sleeve: "Sleeve", inseam: "Inseam", rise: "Rise",
};
const CATEGORIES: Category[] = ["top", "dress", "outerwear", "pants", "skirt"];
/** Measurements worth asking for, per garment type. Anything the listing gave is shown too. */
const FIELDS_BY_CATEGORY: Record<Category, { girth: GirthField[]; linear: LinearField[] }> = {
  top: { girth: ["chest", "waist"], linear: ["length", "shoulder", "sleeve"] },
  outerwear: { girth: ["chest", "waist"], linear: ["length", "shoulder", "sleeve"] },
  dress: { girth: ["chest", "waist", "hips"], linear: ["length", "shoulder"] },
  pants: { girth: ["waist", "hips"], linear: ["rise", "inseam", "length"] },
  skirt: { girth: ["waist", "hips"], linear: ["length"] },
};
const STRETCHES: Stretch[] = ["none", "slight", "moderate", "high"];
const PREFS: FitPreference[] = ["fitted", "regular", "relaxed"];
const SYSTEMS: SizeSystem[] = ["Letter", "US", "UK", "IT", "EU"];


function num(s: string): number | undefined {
  if (s.trim() === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function Options<T extends string>({ value, options, onChange, label, labels }: {
  value: T; options: readonly T[]; onChange: (v: T) => void; label: string; labels?: Partial<Record<T, string>>;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={labels?.[o] ?? o} type="button" className="opt" aria-pressed={value === o} onClick={() => onChange(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}

/** Height: feet + inches when the profile uses inches (stored as total inches), one box in cm. */
function HeightField({ value, unit, onChange }: { value?: number; unit: Unit; onChange: (v?: number) => void }) {
  if (unit === "cm") return <NumField label="Height" unit="cm" value={value} onChange={onChange} />;
  const ft = value !== undefined ? Math.floor(value / 12) : undefined;
  const inch = value !== undefined ? Math.round((value - (ft ?? 0) * 12) * 10) / 10 : undefined;
  const set = (f?: number, i?: number) => onChange(f === undefined && i === undefined ? undefined : (f ?? 0) * 12 + (i ?? 0));
  return (
    <div>
      <span className="text-[13px] text-muted">Height</span>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex items-baseline gap-1">
          <input className="field font-num" inputMode="numeric" aria-label="Height feet" value={ft ?? ""} onChange={(e) => set(num(e.target.value), inch)} />
          <span className="text-[13px] text-muted">ft</span>
        </label>
        <label className="flex items-baseline gap-1">
          <input className="field font-num" inputMode="decimal" aria-label="Height inches" value={inch ?? ""} onChange={(e) => set(ft, num(e.target.value))} />
          <span className="text-[13px] text-muted">in</span>
        </label>
      </div>
    </div>
  );
}

function NumField({ label, value, unit, onChange }: { label: string; value?: number; unit: Unit; onChange: (v?: number) => void }) {
  return (
    <label className="block">
      <span className="text-[13px] text-muted">{label} ({unit})</span>
      <input className="field font-num" inputMode="decimal" value={value ?? ""} onChange={(e) => onChange(num(e.target.value))} />
    </label>
  );
}

function ThemePicker({ theme, onChange }: { theme: ThemeId; onChange: (t: ThemeId) => void }) {
  return (
    <label className="flex items-center gap-2 text-[12px] uppercase tracking-[0.14em] text-muted">
      <span className="sr-only">Theme</span>
      <select
        value={theme}
        onChange={(e) => onChange(e.target.value as ThemeId)}
        className="cursor-pointer border border-line bg-bg px-2 py-1 text-[12px] uppercase tracking-[0.14em] text-fg"
      >
        {THEMES.map((t) => <option key={t.id} value={t.id} className="bg-bg text-fg">{t.label}</option>)}
      </select>
    </label>
  );
}

export default function FittingRoom() {
  const [profile, setProfile] = useState<ProfileInput>(emptyProfile);
  const [garment, setGarment] = useState<GarmentInput>(emptyGarment);
  const [theme, setTheme] = useState<ThemeId>("noir");
  const [paste, setPaste] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<SavedPiece[]>([]);
  const [profileOpen, setProfileOpen] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  const [manual, setManual] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect -- one-time hydration from browser storage */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      // Hydrate from localStorage after mount (avoids SSR mismatch). Moves to Supabase later.
      if (raw) {
        const p = { ...emptyProfile, ...JSON.parse(raw) } as ProfileInput;
        setProfile(p);
        if (p.bust || p.waist || p.hips || p.usualSize) setProfileOpen(false);
      }
      setSaved(loadSaved());
      const t = localStorage.getItem(THEME_KEY) as ThemeId | null;
      if (t && THEMES.some((x) => x.id === t)) setTheme(t);
    } catch {}
    setLoaded(true);
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch {}
  }, [profile, loaded]);

  // ---- Account: follow sign-in state ----
  useEffect(() => {
    const sb = supabase();
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null));
    const { data } = sb.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  /* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- sync runs once per sign-in */
  // On sign-in: pull the account's profile and pieces, and upload anything only saved on this device.
  useEffect(() => {
    if (!loaded) return;
    if (!user) { setCloudReady(false); return; }
    let cancelled = false;
    (async () => {
      setSyncing(true);
      try {
        const cloud = await loadCloud(user.id);
        if (cancelled || !cloud) return;
        const localProfile = profile;
        const hasLocalBody = !!(localProfile.bust || localProfile.waist || localProfile.hips);
        if (cloud.profile) {
          setProfile({ ...emptyProfile, ...cloud.profile });
          if (cloud.profile.bust || cloud.profile.waist || cloud.profile.hips || cloud.profile.usualSize) setProfileOpen(false);
        } else if (hasLocalBody) {
          await saveProfileCloud(user.id, localProfile, theme);
        }
        if (cloud.theme && THEMES.some((t) => t.id === cloud.theme)) setTheme(cloud.theme as ThemeId);
        const { merged, toUpload } = mergePieces(loadSaved(), cloud.pieces);
        await upsertPiecesCloud(toUpload);
        if (cancelled) return;
        setSaved(merged);
        storeSaved(merged);
        setCloudReady(true);
      } catch (err) {
        console.error("Sync failed", err);
      } finally {
        if (!cancelled) setSyncing(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id, loaded]);
  /* eslint-enable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */

  // Save profile + theme to the account (debounced) once synced.
  useEffect(() => {
    if (!user || !cloudReady) return;
    const t = setTimeout(() => { saveProfileCloud(user.id, profile, theme).catch((e) => console.error(e)); }, 800);
    return () => clearTimeout(t);
  }, [profile, theme, user, cloudReady]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    if (!loaded) return;
    try { localStorage.setItem(THEME_KEY, theme); } catch {}
  }, [theme, loaded]);

  const reference = useMemo(() => referenceFor(saved, garment.category, currentId ?? undefined), [saved, garment.category, currentId]);
  const report = useMemo(
    () => fitReport(normalizeGarment(garment), normalizeProfile({ ...profile, favorite: reference?.garment })),
    [garment, profile, reference],
  );
  const current = saved.find((p) => p.id === currentId);

  const updateSaved = (fn: (list: SavedPiece[]) => SavedPiece[]) =>
    setSaved((list) => {
      const next = fn(list);
      storeSaved(next);
      if (user && cloudReady) {
        // Push only what changed: new/edited pieces up, removed pieces deleted.
        const before = new Map(list.map((p) => [p.id, p]));
        const changed = next.filter((p) => before.get(p.id) !== p);
        const removed = list.filter((p) => !next.some((n) => n.id === p.id));
        upsertPiecesCloud(changed).catch((e) => console.error(e));
        removed.forEach((p) => deletePieceCloud(p.id).catch((e) => console.error(e)));
      }
      return next;
    });

  const savePiece = () => {
    if (current) {
      updateSaved((list) => list.map((p) => (p.id === current.id ? { ...p, garment, report, title: listingTitle ?? p.title } : p)));
      return;
    }
    const piece: SavedPiece = {
      id: newId(),
      title: listingTitle ?? titleFrom(paste),
      url: sourceUrl ?? undefined,
      savedAt: new Date().toISOString(),
      garment,
      report,
      fitsMe: false,
    };
    updateSaved((list) => [piece, ...list]);
    setCurrentId(piece.id);
  };
  const toggleFitsMe = (id: string) => updateSaved((list) => list.map((p) => (p.id === id ? { ...p, fitsMe: !p.fitsMe } : p)));
  const removePiece = (id: string) => {
    updateSaved((list) => list.filter((p) => p.id !== id));
    if (currentId === id) setCurrentId(null);
  };
  const openPiece = (p: SavedPiece) => {
    setGarment(p.garment);
    setCurrentId(p.id);
    setListingTitle(p.title);
    setSourceUrl(p.url ?? null);
    setFound(null);
    setBlocked(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const setGirth = (f: GirthField, value?: number, kind?: GirthKind) =>
    setGarment((g) => {
      const prev = g.girth[f];
      const girth = { ...g.girth };
      if (value === undefined && kind === undefined) delete girth[f];
      else girth[f] = { value: value ?? prev?.value ?? 0, kind: kind ?? prev?.kind ?? "flat" };
      return { ...g, girth };
    });
  const setLinear = (f: LinearField, value?: number) =>
    setGarment((g) => {
      const linear = { ...g.linear };
      if (value === undefined) delete linear[f]; else linear[f] = value;
      return { ...g, linear };
    });

  const [busy, setBusy] = useState(false);
  const [listingTitle, setListingTitle] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const isLink = /^https?:\/\/\S+$/i.test(paste.trim());

  const applyText = (text: string, title?: string) => {
    const e = extractFromText(text);
    const guessed = guessCategory(`${title ?? ""}\n${text.slice(0, 400)}`);
    setGarment((g) => applyExtracted({ ...g, girth: {}, linear: {}, category: guessed ?? g.category }, e));
    setFound(e.found);
  };

  const fetchListing = async (url: string): Promise<{ title?: string; text: string } | null> => {
    try {
      const res = await fetch("/api/listing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      return res.ok && data.text ? { title: data.title, text: data.text } : null;
    } catch {
      return null;
    }
  };

  // ---- Optional: clothes the shopper owns and likes the fit of ----
  const [fitPaste, setFitPaste] = useState("");
  const [fitBusy, setFitBusy] = useState(false);
  const [fitMsg, setFitMsg] = useState<string | null>(null);
  const fitIsLink = /^https?:\/\/\S+$/i.test(fitPaste.trim());

  const addFitPiece = async () => {
    const input = fitPaste.trim();
    if (!input) return;
    setFitMsg(null);
    setFitBusy(true);
    const page = fitIsLink ? await fetchListing(input) : { title: undefined, text: input };
    setFitBusy(false);
    if (!page) {
      setFitMsg("That shop doesn't let us read its pages. Paste the item's description with its measurements instead.");
      return;
    }
    const e = extractFromText(page.text);
    if (!Object.keys(e.girth).length && !Object.keys(e.linear).length) {
      setFitMsg("No measurements found for this piece. Paste a description that lists them, or measure it flat at home.");
      return;
    }
    const title = page.title ?? titleFrom(page.text);
    const category = guessCategory(`${title}\n${page.text}`) ?? "top";
    const g = applyExtracted({ ...emptyGarment, category }, e);
    const piece: SavedPiece = {
      id: newId(),
      title,
      url: fitIsLink ? input : undefined,
      savedAt: new Date().toISOString(),
      garment: g,
      report: fitReport(normalizeGarment(g), normalizeProfile(profile)),
      fitsMe: true,
    };
    updateSaved((list) => [piece, ...list]);
    setFitPaste("");
    setFitMsg(`Added "${title}" as a ${category} that fits you.`);
  };
  const setPieceCategory = (id: string, category: Category) =>
    updateSaved((list) => list.map((p) => (p.id === id ? { ...p, garment: { ...p.garment, category } } : p)));

  const runExtract = async () => {
    setBlocked(false);
    setCurrentId(null);
    setSourceUrl(isLink ? paste.trim() : null);
    if (!isLink) { setListingTitle(null); applyText(paste); return; }
    setBusy(true);
    setFound(null);
    const data = await fetchListing(paste.trim());
    setBusy(false);
    if (!data) { setBlocked(true); setListingTitle(null); return; }
    setListingTitle(data.title ?? null);
    applyText(data.text, data.title);
  };

  const u = profile.unit;
  const hasBody = !!(profile.bust || profile.waist || profile.hips);
  const head = reportTitle(report);
  const TONE_CLASS = { accent: "text-accent", warn: "text-warn", alert: "text-alert", muted: "text-muted" } as const;
  const v = { title: head.title, tone: TONE_CLASS[head.tone] };
  const usualSystem: SizeSystem = profile.usualSystem ?? "Letter";
  const usualLabel = profile.usualValue ? (usualSystem === "Letter" ? profile.usualValue : `${usualSystem} ${profile.usualValue}`) : profile.usualSize;
  const hasPiece = Object.keys(garment.girth).length + Object.keys(garment.linear).length > 0 || !!garment.model || !!garment.sizeChart || !!garment.tagSize;
  const showPiece = manual || found !== null || !!currentId;
  const fields = FIELDS_BY_CATEGORY[garment.category];
  const visibleGirth = GIRTH_FIELDS.filter((f) => fields.girth.includes(f) || garment.girth[f]);
  const visibleLinear = LINEAR_FIELDS.filter((f) => fields.linear.includes(f) || garment.linear[f] !== undefined);
  const ease = (x: number) => `${x >= 0 ? "+" : "−"}${round(Math.abs(fromInches(x, u)))}${u === "in" ? "″" : " cm"}`;
  const bodyLine = [profile.bust, profile.waist, profile.hips].filter(Boolean).join(" · ");

  return (
    <div className="flex min-h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-5 sm:px-12">
        <div className="font-display text-[20px] tracking-[0.18em]">NEVER FIT BORING</div>
        <div className="flex flex-wrap items-center gap-6">
          <ThemePicker theme={theme} onChange={setTheme} />
          <Account user={user} syncing={syncing} />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[600px] flex-col gap-10 px-6 py-12">
        {/* ---------- Left: you + the piece ---------- */}
        <section className="min-w-0">
          {(
            <div className="mb-10">
              <h1 className="font-display text-[44px] font-normal leading-[1.05] tracking-[-0.01em]">Will it fit you?</h1>
              <p className="mt-3 text-[16px] text-soft">
                Found a piece you want to buy? Copy its web link (from Etsy, eBay, a shop…) and paste it below.
              </p>
            </div>
          )}
          <details open={profileOpen} onToggle={(e) => setProfileOpen(e.currentTarget.open)} className="border-y border-line py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between">
              <span className="eyebrow">Your measurements</span>
              <span className="text-[13px] text-soft">{hasBody || profile.usualSize ? [hasBody ? `${bodyLine} ${u}` : null, usualLabel ? `usually ${usualLabel}` : null, profile.preference].filter(Boolean).join(" · ") : "Add yours"}</span>
            </summary>
            <div className="mt-4 space-y-4">
              <Options label="Units" value={profile.unit} options={["in", "cm"] as const} onChange={(unit) => setProfile({ ...profile, unit })} />
              <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                <NumField label="Bust / chest" unit={u} value={profile.bust} onChange={(bust) => setProfile({ ...profile, bust })} />
                <NumField label="Waist" unit={u} value={profile.waist} onChange={(waist) => setProfile({ ...profile, waist })} />
                <NumField label="Hips" unit={u} value={profile.hips} onChange={(hips) => setProfile({ ...profile, hips })} />
                <HeightField unit={u} value={profile.height} onChange={(height) => setProfile({ ...profile, height })} />
              </div>
              <div>
                <div className="mb-2 text-[13px] text-muted">I like my clothes</div>
                <Options label="Fit preference" value={profile.preference} options={PREFS} onChange={(preference) => setProfile({ ...profile, preference })} />
              </div>
              <div>
                <div className="mb-2 text-[13px] text-muted">Size I usually wear today (in any size system)</div>
                <Options
                  label="Size system"
                  value={usualSystem}
                  options={SYSTEMS}
                  labels={{ Letter: "XS–XXL" }}
                  onChange={(usualSystem) => setProfile({ ...profile, usualSystem, usualValue: undefined, usualSize: undefined })}
                />
                <div className="mt-2">
                  <Options
                    label="Usual size"
                    value={profile.usualValue ?? (usualSystem === "Letter" ? profile.usualSize ?? "" : "")}
                    options={SIZE_OPTIONS[usualSystem]}
                    onChange={(v) => {
                      const same = (profile.usualValue ?? profile.usualSize) === v;
                      setProfile({ ...profile, usualSystem, usualValue: same ? undefined : v, usualSize: same ? undefined : usualToLetter(usualSystem, v) });
                    }}
                  />
                </div>
              </div>
              <p className="text-[12px] text-muted">Body measurements, all the way around. {user ? "Saved to your account." : "Saved in this browser — sign in to keep them everywhere."}</p>

              <div className="border-t border-line pt-4">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[14px] text-fg">Clothes that fit you</span>
                  <span className="text-[12px] text-muted">optional</span>
                </div>
                <p className="mt-1 text-[13px] text-soft">
                  Add a few pieces you bought and love the fit of. New items get compared against them — the most accurate check.
                </p>
                <label className="mt-3 block">
                  <span className="sr-only">Link or description of a piece that fits you</span>
                  <textarea
                    className="field h-20 text-[14px]"
                    placeholder="Paste its product link — or its description with measurements"
                    value={fitPaste}
                    onChange={(e) => { setFitPaste(e.target.value); setFitMsg(null); }}
                  />
                </label>
                <button type="button" className="btn-line mt-2" onClick={addFitPiece} disabled={!fitPaste.trim() || fitBusy}>
                  {fitBusy ? "Reading…" : "Add piece"}
                </button>
                {fitMsg && <p className="mt-2 text-[13px] text-soft">{fitMsg}</p>}
                {saved.some((p) => p.fitsMe) && (
                  <ul className="mt-3 divide-y divide-line">
                    {saved.filter((p) => p.fitsMe).map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0 truncate text-[14px]">{p.title}</span>
                        <span className="flex shrink-0 items-center gap-3">
                          <label>
                            <span className="sr-only">Type of {p.title}</span>
                            <select
                              className="bg-transparent text-[12px] uppercase tracking-[0.08em] text-muted"
                              value={p.garment.category}
                              onChange={(e) => setPieceCategory(p.id, e.target.value as Category)}
                            >
                              {CATEGORIES.map((c) => <option key={c} value={c} className="bg-bg text-fg">{c}</option>)}
                            </select>
                          </label>
                          <button type="button" onClick={() => removePiece(p.id)} className="text-[12px] uppercase tracking-[0.1em] text-muted hover:text-alert">
                            Remove
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </details>

          {saved.length > 0 && (
            <details className="border-b border-line py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between">
                <span className="eyebrow">Saved pieces</span>
                <span className="text-[13px] text-soft">{saved.length} saved · {saved.filter((p) => p.fitsMe).length} fit me</span>
              </summary>
              <ul className="mt-3 divide-y divide-line">
                {saved.map((p) => (
                  <li key={p.id} className={`py-3 ${p.id === currentId ? "opacity-100" : ""}`}>
                    <div className="flex items-start justify-between gap-3">
                      <button type="button" onClick={() => openPiece(p)} className="min-w-0 text-left">
                        <div className="truncate font-display text-[17px] leading-snug">{p.title}</div>
                        <div className="text-[13px] text-soft">
                          {reportTitle(p.report).title} {reportTitle(p.report).sub}
                        </div>
                        <div className="text-[12px] text-muted">
                          {p.garment.category} · saved {new Date(p.savedAt).toLocaleDateString()}{p.fitsMe ? " · fits me — used as your reference" : ""}
                        </div>
                      </button>
                      <div className="flex shrink-0 gap-3 text-[12px] uppercase tracking-[0.1em]">
                        {p.url && <a href={p.url} target="_blank" rel="noreferrer" className="text-muted hover:text-fg">Listing</a>}
                        <button type="button" onClick={() => toggleFitsMe(p.id)} className={p.fitsMe ? "text-accent" : "text-muted hover:text-fg"} aria-pressed={p.fitsMe}>
                          Fits me
                        </button>
                        <button type="button" onClick={() => removePiece(p.id)} className="text-muted hover:text-alert">Remove</button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="eyebrow mt-10">Item you want to buy</div>
          <div className="mt-3">
            <div className="mb-2 text-[13px] text-muted">What is it?</div>
            <Options label="Garment type" value={garment.category} options={CATEGORIES} onChange={(category) => setGarment({ ...garment, category })} />
          </div>
          <label className="mt-5 block">
            <span className="sr-only">Listing link or description</span>
            <textarea
              className="field h-24 text-[14px]"
              placeholder="Paste the link of the item you want to buy — or copy its description here"
              value={paste}
              onChange={(e) => { setPaste(e.target.value); setBlocked(false); }}
            />
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <button className="btn-accent" type="button" onClick={runExtract} disabled={!paste.trim() || busy}>
              {busy ? "Checking…" : "Check fit"}
            </button>
            {!showPiece && (
              <button type="button" className="text-[13px] text-muted underline underline-offset-4 hover:text-fg" onClick={() => setManual(true)}>
                or type measurements yourself
              </button>
            )}
          </div>
          {listingTitle && <p className="mt-4 font-display text-[20px] leading-snug">{listingTitle}</p>}
          {blocked && (
            <p className="mt-3 text-[13px] text-warn">
              This shop doesn&apos;t let us open its pages. Copy the item’s description and paste it here instead, or use the Chrome plugin on the item page.
            </p>
          )}
          {found && found.length === 0 && (
            <p className="mt-3 text-[13px] text-soft">The item page doesn’t list measurements. Add them below if you have them, or ask the seller.</p>
          )}

          {showPiece && (
            <details className="mt-6 border-t border-line pt-4" open={!hasPiece}>
              <summary className="cursor-pointer list-none text-[13px] text-muted hover:text-fg">
                {hasPiece ? "Measurements we read — " : "Add measurements — "}
                <span className="underline underline-offset-4">{hasPiece ? "check or edit" : "open"}</span>
              </summary>
              <div className="mt-4 space-y-4">
                {visibleGirth.map((f) => {
                  const m = garment.girth[f];
                  return (
                    <div key={f} className="grid grid-cols-[1fr_auto] items-end gap-3">
                      <NumField label={GIRTH_LABEL[f]} unit={garment.unit} value={m?.value} onChange={(val) => setGirth(f, val)} />
                      <Options
                        label={`${GIRTH_LABEL[f]} measured`}
                        value={m?.kind === "circumference" ? "around" : "flat"}
                        options={["flat", "around"] as const}
                        onChange={(k) => m && setGirth(f, m.value, k === "around" ? "circumference" : "flat")}
                      />
                    </div>
                  );
                })}
                <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                  {visibleLinear.map((f) => (
                    <NumField key={f} label={LINEAR_LABEL[f]} unit={garment.unit} value={garment.linear[f]} onChange={(val) => setLinear(f, val)} />
                  ))}
                </div>
              </div>

              <details className="mt-5">
                <summary className="cursor-pointer list-none text-[13px] text-muted hover:text-fg">
                  Fabric &amp; units: {garment.stretch === "none" ? "no stretch" : `${garment.stretch} stretch`} · {garment.unit}
                  {garment.material ? ` · ${garment.material}` : ""} <span className="underline underline-offset-4">change</span>
                </summary>
                <div className="mt-4 space-y-4">
                  <div>
                    <div className="mb-2 text-[13px] text-muted">Fabric stretch</div>
                    <Options label="Fabric stretch" value={garment.stretch} options={STRETCHES} onChange={(stretch) => setGarment({ ...garment, stretch })} />
                  </div>
                  <div>
                    <div className="mb-2 text-[13px] text-muted">Listing units</div>
                    <Options label="Listing units" value={garment.unit} options={["in", "cm"] as const} onChange={(unit) => setGarment({ ...garment, unit })} />
                  </div>
                  <label className="block">
                    <span className="text-[13px] text-muted">Material</span>
                    <input className="field" value={garment.material ?? ""} onChange={(e) => setGarment({ ...garment, material: e.target.value || undefined })} />
                  </label>
                </div>
              </details>
            </details>
          )}
        </section>

        {/* ---------- Right: your fit ---------- */}
        {showPiece && (
        <section className="min-w-0 border-t border-line pt-10">
          <div className="eyebrow text-accent!">Your fit</div>
          <h1 className={`mt-3 font-display text-[44px] font-normal leading-[1.05] tracking-[-0.01em] ${v.tone}`}>{v.title}</h1>
          {head.sub && <p className="mt-2 text-[16px] text-soft">{head.sub}</p>}

          {head.cells.length > 0 && (
            <div className="mt-6 grid grid-cols-3 border-y border-line">
              {head.cells.map((c, i) => (
                <div key={c.zone} className={`py-4 ${i === 0 ? "pr-3" : "border-l border-line px-3"}`}>
                  <div className="eyebrow">{c.zone}</div>
                  <div className={`mt-1 font-display text-[24px] ${TONE_CLASS[c.tone]}`}>{c.word}</div>
                </div>
              ))}
            </div>
          )}

          <details className="mt-5">
            <summary className="cursor-pointer list-none text-[13px] text-muted hover:text-fg">
              <span className="underline underline-offset-4">Details</span>
            </summary>
            <ul className="mt-3 space-y-1 text-[14px] text-soft">
              {report.chart?.lines.map((l) => (
                <li key={`c-${l.zone}`}><span className="capitalize text-fg">{l.zone}</span>: you {fmt(l.you, u)}, size fits {fmt(l.range[0], u)}–{fmt(l.range[1], u)}</li>
              ))}
              {report.model?.comparisons.map((c) => (
                <li key={`m-${c.zone}`}><span className="capitalize text-fg">{c.zone}</span>: {c.note}</li>
              ))}
              {report.favorite.map((f) => (
                <li key={`f-${f.field}`}><span className="capitalize text-fg">{f.field}</span>: {f.note}</li>
              ))}
              {report.zones.filter((z) => z.garment !== undefined && z.body !== undefined).map((z) => (
                <li key={`z-${z.zone}`}><span className="capitalize text-fg">{z.zone}</span>: garment {fmt(z.garment!, u)} around, you {fmt(z.body!, u)}{z.ease !== undefined ? ` (${ease(z.ease)})` : ""}</li>
              ))}
              {report.unknowns.map((x) => <li key={x}>{x}</li>)}
            </ul>
          </details>

          <div className="mt-8 flex flex-wrap gap-3">
            <button type="button" className="btn-accent" onClick={savePiece} disabled={!hasPiece}>
              {current ? "Update saved piece" : "Save to my profile"}
            </button>
            {current && (
              <button type="button" className="btn-line" aria-pressed={current.fitsMe} onClick={() => toggleFitsMe(current.id)}>
                {current.fitsMe ? "✓ Fits me" : "I own it — it fits"}
              </button>
            )}
            <button type="button" className="btn-line" disabled title="AI try-on is coming next">See it on me · soon</button>
          </div>
          <p className="mt-4 text-[12px] text-muted">
            Estimates from flat measurements. A try-on preview will show appearance, not physical fit.
          </p>
        </section>
        )}
      </main>
    </div>
  );
}
