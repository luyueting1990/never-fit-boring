"use client";

// Account storage: the signed-in shopper's profile and saved pieces in Supabase.
// Row-level security means each user only ever reads and writes their own rows.

import type { ProfileInput } from "./measure";
import type { SavedPiece } from "./saved";
import { supabase } from "./supabase";

interface PieceRow {
  id: string;
  title: string;
  url: string | null;
  garment: SavedPiece["garment"];
  report: SavedPiece["report"];
  fits_me: boolean;
  saved_at: string;
}

const toPiece = (r: PieceRow): SavedPiece => ({
  id: r.id, title: r.title, url: r.url ?? undefined, garment: r.garment, report: r.report, fitsMe: r.fits_me, savedAt: r.saved_at,
});
const toRow = (p: SavedPiece) => ({
  id: p.id, title: p.title, url: p.url ?? null, garment: p.garment, report: p.report, fits_me: p.fitsMe, saved_at: p.savedAt,
});

export async function loadCloud(userId: string) {
  const sb = supabase();
  if (!sb) return null;
  const [prof, pieces] = await Promise.all([
    sb.from("profiles").select("data, theme").eq("id", userId).maybeSingle(),
    sb.from("saved_pieces").select("*").order("saved_at", { ascending: false }),
  ]);
  if (prof.error) throw prof.error;
  if (pieces.error) throw pieces.error;
  return {
    profile: (prof.data?.data ?? null) as ProfileInput | null,
    theme: (prof.data?.theme ?? null) as string | null,
    pieces: ((pieces.data ?? []) as PieceRow[]).map(toPiece),
  };
}

export async function saveProfileCloud(userId: string, profile: ProfileInput, theme: string) {
  const sb = supabase();
  if (!sb) return;
  const { error } = await sb.from("profiles").upsert({ id: userId, data: profile, theme, updated_at: new Date().toISOString() });
  if (error) throw error;
}

export async function upsertPiecesCloud(pieces: SavedPiece[]) {
  const sb = supabase();
  if (!sb || !pieces.length) return;
  const { error } = await sb.from("saved_pieces").upsert(pieces.map(toRow));
  if (error) throw error;
}

export async function deletePieceCloud(id: string) {
  const sb = supabase();
  if (!sb) return;
  const { error } = await sb.from("saved_pieces").delete().eq("id", id);
  if (error) throw error;
}

/** Union of local and cloud pieces by id; the cloud copy wins on conflict. */
export function mergePieces(local: SavedPiece[], cloud: SavedPiece[]): { merged: SavedPiece[]; toUpload: SavedPiece[] } {
  const ids = new Set(cloud.map((p) => p.id));
  const toUpload = local.filter((p) => !ids.has(p.id));
  const merged = [...cloud, ...toUpload].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return { merged, toUpload };
}
