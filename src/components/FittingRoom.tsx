"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Category, FitPreference, GarmentInput, GIRTH_FIELDS, GirthField, GirthKind, LINEAR_FIELDS, LinearField,
  ProfileInput, Stretch, Unit, fmt, normalizeGarment, normalizeProfile,
} from "@/lib/measure";
import { Band, fitReport, FitReport } from "@/lib/fit";
import { applyExtracted, extractFromText } from "@/lib/extract";

const PROFILE_KEY = "nfb.profile.v1";

const emptyProfile: ProfileInput = { unit: "in", preference: "regular" };
const emptyGarment: GarmentInput = { category: "top", stretch: "none", unit: "in", girth: {}, linear: {} };

const GIRTH_LABEL: Record<GirthField, string> = { chest: "Chest / P2P", waist: "Waist", hips: "Hips" };
const LINEAR_LABEL: Record<LinearField, string> = {
  length: "Length", shoulder: "Shoulder", sleeve: "Sleeve", inseam: "Inseam", rise: "Rise",
};
const CATEGORIES: Category[] = ["top", "dress", "outerwear", "pants", "skirt"];
const STRETCHES: Stretch[] = ["none", "slight", "moderate", "high"];
const PREFS: FitPreference[] = ["fitted", "regular", "relaxed"];

const BAND_COLOR: Record<Band, string> = {
  "too-small": "bg-hot text-white",
  "stretch-fit": "bg-violet text-white",
  "very-snug": "bg-butter",
  fitted: "bg-lime",
  relaxed: "bg-sky",
  oversized: "bg-white",
};

const VERDICT_STYLE: Record<FitReport["verdict"], string> = {
  "likely-fits": "bg-lime",
  "may-be-tight": "bg-butter",
  "likely-too-small": "bg-hot text-white",
  "not-enough-info": "bg-sky",
};

function num(s: string): number | undefined {
  if (s.trim() === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function Chips<T extends string>({ value, options, onChange }: { value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={o} type="button" className="chip capitalize" aria-pressed={value === o} onClick={() => onChange(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}

function NumField({ label, value, unit, onChange }: { label: string; value?: number; unit: Unit; onChange: (v?: number) => void }) {
  return (
    <label className="block text-sm font-semibold">
      {label} <span className="font-normal opacity-60">({unit})</span>
      <input
        className="field mt-1"
        inputMode="decimal"
        value={value ?? ""}
        onChange={(e) => onChange(num(e.target.value))}
      />
    </label>
  );
}

export default function FittingRoom() {
  const [profile, setProfile] = useState<ProfileInput>(emptyProfile);
  const [garment, setGarment] = useState<GarmentInput>(emptyGarment);
  const [paste, setPaste] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      // Hydrate from localStorage after mount (avoids SSR mismatch). Moves to Supabase later.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (raw) setProfile({ ...emptyProfile, ...JSON.parse(raw) });
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch {}
  }, [profile, loaded]);

  const report = useMemo(
    () => fitReport(normalizeGarment(garment), normalizeProfile(profile)),
    [garment, profile],
  );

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

  const runExtract = () => {
    const e = extractFromText(paste);
    setGarment((g) => applyExtracted(g, e));
    setFound(e.found);
  };

  const u = profile.unit;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-5xl leading-none tracking-tight sm:text-7xl">
            NEVER FIT <span className="text-hot">BORING</span>
          </h1>
          <p className="mt-2 max-w-xl text-lg">
            Paste a vintage listing, check the numbers, get an honest fit report. Free, no points needed.
          </p>
        </div>
        <span className="chip bg-butter! cursor-default">Phase 1 · fit engine</span>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_1fr_1.15fr]">
        {/* ---------- Profile ---------- */}
        <section className="card p-5">
          <h2 className="font-display mb-4 text-xl">1 · YOU</h2>
          <div className="mb-4">
            <div className="mb-1 text-sm font-semibold">Units</div>
            <Chips value={profile.unit} options={["in", "cm"] as const} onChange={(unit) => setProfile({ ...profile, unit })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <NumField label="Bust / chest" unit={u} value={profile.bust} onChange={(bust) => setProfile({ ...profile, bust })} />
            <NumField label="Waist" unit={u} value={profile.waist} onChange={(waist) => setProfile({ ...profile, waist })} />
            <NumField label="Hips" unit={u} value={profile.hips} onChange={(hips) => setProfile({ ...profile, hips })} />
            <NumField label="Height" unit={u} value={profile.height} onChange={(height) => setProfile({ ...profile, height })} />
          </div>
          <div className="mt-4">
            <div className="mb-1 text-sm font-semibold">I like my clothes…</div>
            <Chips value={profile.preference} options={PREFS} onChange={(preference) => setProfile({ ...profile, preference })} />
          </div>
          <p className="mt-4 text-xs opacity-60">Body measurements, all the way around. Saved only in this browser.</p>
        </section>

        {/* ---------- Garment ---------- */}
        <section className="card p-5">
          <h2 className="font-display mb-4 text-xl">2 · THE PIECE</h2>
          <label className="block text-sm font-semibold">
            Paste listing text
            <textarea
              className="field mt-1 h-24 text-sm"
              placeholder={'e.g. 80s silk blouse. P2P 19", length 25", sleeve 23". 100% silk, no stretch.'}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
          </label>
          <button className="btn mt-2" type="button" onClick={runExtract} disabled={!paste.trim()}>
            Pull measurements
          </button>
          {found && (
            <p className="mt-2 text-xs">
              {found.length ? <>Found: {found.join(" · ")}. <b>Check them below.</b></> : "Nothing recognized — enter numbers below."}
            </p>
          )}

          <div className="mt-4 space-y-3">
            <div>
              <div className="mb-1 text-sm font-semibold">Type</div>
              <Chips value={garment.category} options={CATEGORIES} onChange={(category) => setGarment({ ...garment, category })} />
            </div>
            <div>
              <div className="mb-1 text-sm font-semibold">Fabric stretch</div>
              <Chips value={garment.stretch} options={STRETCHES} onChange={(stretch) => setGarment({ ...garment, stretch })} />
            </div>
            <div>
              <div className="mb-1 text-sm font-semibold">Listing units</div>
              <Chips value={garment.unit} options={["in", "cm"] as const} onChange={(unit) => setGarment({ ...garment, unit })} />
            </div>
            {GIRTH_FIELDS.map((f) => {
              const m = garment.girth[f];
              return (
                <div key={f} className="grid grid-cols-[1fr_auto] items-end gap-2">
                  <NumField label={GIRTH_LABEL[f]} unit={garment.unit} value={m?.value} onChange={(v) => setGirth(f, v)} />
                  <Chips
                    value={m?.kind ?? "flat"}
                    options={["flat", "circumference"] as const}
                    onChange={(kind) => m && setGirth(f, m.value, kind)}
                  />
                </div>
              );
            })}
            <div className="grid grid-cols-2 gap-3">
              {LINEAR_FIELDS.map((f) => (
                <NumField key={f} label={LINEAR_LABEL[f]} unit={garment.unit} value={garment.linear[f]} onChange={(v) => setLinear(f, v)} />
              ))}
            </div>
            <label className="block text-sm font-semibold">
              Material
              <input className="field mt-1" value={garment.material ?? ""} onChange={(e) => setGarment({ ...garment, material: e.target.value || undefined })} />
            </label>
          </div>
        </section>

        {/* ---------- Report ---------- */}
        <section className="card p-5 lg:sticky lg:top-6 lg:self-start">
          <h2 className="font-display mb-4 text-xl">3 · FIT REPORT</h2>
          <div className={`rounded-xl border-2 border-ink p-4 ${VERDICT_STYLE[report.verdict]}`}>
            <div className="text-xs font-bold uppercase tracking-wider">{report.verdict.replace(/-/g, " ")}</div>
            <div className="font-display mt-1 text-lg leading-snug">{report.headline}</div>
            <div className="mt-2 text-xs font-semibold">Confidence: {report.confidence}</div>
          </div>
          {report.preferenceNote && <p className="mt-3 text-sm">{report.preferenceNote}</p>}

          <ul className="mt-4 space-y-2">
            {report.zones.map((z) => (
              <li key={z.zone} className="rounded-xl border-2 border-ink p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold capitalize">
                    {z.zone} {!z.critical && <span className="text-xs font-normal opacity-60">(secondary)</span>}
                  </span>
                  {z.band && <span className={`chip cursor-default ${BAND_COLOR[z.band]}`}>{z.band.replace("-", " ")}</span>}
                </div>
                {z.garment !== undefined && z.body !== undefined && (
                  <div className="mt-1 text-xs opacity-70">
                    Garment {fmt(z.garment, u)} around · you {fmt(z.body, u)}
                  </div>
                )}
                <p className="mt-1 text-sm">{z.note}</p>
              </li>
            ))}
          </ul>

          {report.favorite.length > 0 && (
            <div className="mt-4">
              <h3 className="font-bold">vs. your favorite piece</h3>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {report.favorite.map((f) => <li key={f.field}><span className="capitalize">{f.field}</span>: {f.note}</li>)}
              </ul>
            </div>
          )}

          <div className="mt-4">
            <h3 className="font-bold">What the numbers can&apos;t tell you</h3>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {report.unknowns.map((x) => <li key={x}>{x}</li>)}
            </ul>
          </div>
          <p className="mt-4 text-xs opacity-60">
            Estimates from flat measurements. A try-on preview (coming next) shows appearance, not physical fit.
          </p>
        </section>
      </div>
    </main>
  );
}
