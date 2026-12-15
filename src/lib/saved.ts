// Saved pieces: a listing, its measurements and the fit report at the time it was saved.
// Stored in this browser for now; the same shape moves to Supabase with accounts.

import type { GarmentInput } from "./measure";
import type { FitReport } from "./fit";

export interface SavedPiece {
  id: string;
  title: string;
  url?: string;
  image?: string; // product photo (from the page's og:image)
  savedAt: string; // ISO date
  garment: GarmentInput;
  report: FitReport; // snapshot when saved
  fitsMe: boolean; // owned and fits → used as the reference for this garment type
}

const KEY = "nfb.saved.v1";

export function loadSaved(): SavedPiece[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as SavedPiece[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function storeSaved(list: SavedPiece[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
}

export function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** The newest "fits me" piece of the same garment type, used as the comparison reference. */
export function referenceFor(list: SavedPiece[], category: GarmentInput["category"], excludeId?: string): SavedPiece | undefined {
  return list
    .filter((p) => p.fitsMe && p.garment.category === category && p.id !== excludeId)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
}

export function titleFrom(text: string, fallback = "Untitled piece"): string {
  const line = text.trim().split(/\n|\.\s/)[0]?.trim() ?? "";
  if (!line || /^https?:\/\//i.test(line)) return fallback;
  return line.length > 70 ? `${line.slice(0, 67)}…` : line;
}
