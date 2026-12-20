// Social-Media-Modul: Konten, Beiträge, Medien-Upload und Aufrufe der Edge Functions.
// Die Zugangs-Token liegen ausschliesslich serverseitig; die App sieht nur Anzeigedaten.
import { Platform } from "react-native";
import { supabase } from "./supabase";
import { funktionsFehlerText } from "./function-fehler";
import { MAX_VIDEO_BYTES } from "./social-regeln";
import type { Medium, Plattform, ZielStatus } from "./social-regeln";

export * from "./social-regeln";

const db = supabase as any;

export interface Konto {
  id: string;
  plattform: Plattform;
  extern_id: string;
  typ: string;
  name: string;
  bild_url: string | null;
  status: "verbunden" | "abgelaufen" | "fehler";
  status_hinweis: string | null;
  laeuft_ab_am: string | null;
  created_at: string;
}

export interface Ziel {
  id: string;
  post_id: string;
  account_id: string;
  text: string | null;
  optionen: Record<string, unknown>;
  status: ZielStatus;
  extern_id: string | null;
  extern_url: string | null;
  fehler: string | null;
  versuche: number;
  veroeffentlicht_am: string | null;
}

export interface Beitrag {
  id: string;
  titel: string | null;
  text: string;
  link_url: string | null;
  medien: Medium[];
  status: "entwurf" | "geplant";
  geplant_am: string | null;
  created_at: string;
  ziele: Ziel[];
}

export interface BeitragEingabe {
  text: string;
  linkUrl: string | null;
  medien: Medium[];
  status: "entwurf" | "geplant";
  geplantAm: Date | null;
  ziele: { accountId: string; text: string | null; optionen: Record<string, unknown> }[];
}

// ── Konten ───────────────────────────────────────────────────────────────

export async function getKonten(): Promise<Konto[]> {
  const { data, error } = await db
    .from("social_accounts")
    .select("id, plattform, extern_id, typ, name, bild_url, status, status_hinweis, laeuft_ab_am, created_at")
    .order("plattform").order("name");
  if (error) throw new Error(error.message);
  return data || [];
}

async function aufruf<T = any>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke("social-api", { body });
  if (error) throw new Error(await funktionsFehlerText(error, fallback));
  if (data?.error) throw new Error(String(data.error));
  return data as T;
}

/** Öffnet die Anmeldeseite der Plattform. Im Web im selben Tab, damit die Rückkehr wieder hier landet. */
export async function verbindungStarten(plattform: Plattform): Promise<void> {
  const rueckkehr = Platform.OS === "web" && typeof window !== "undefined"
    ? `${window.location.origin}/social-media`
    : undefined;
  const { url } = await aufruf<{ url: string }>({ action: "oauth_start", plattform, rueckkehr }, "Anmeldung konnte nicht gestartet werden.");
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.location.href = url;
  } else {
    const { Linking } = await import("react-native");
    await Linking.openURL(url);
  }
}

export async function kontoTrennen(accountId: string): Promise<void> {
  await aufruf({ action: "disconnect", accountId }, "Konto konnte nicht getrennt werden.");
}

// ── Beiträge ─────────────────────────────────────────────────────────────

export async function getBeitraege(): Promise<Beitrag[]> {
  const { data, error } = await db
    .from("social_posts")
    .select("*, ziele:social_post_targets(*)")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(error.message);
  return (data || []).map((p: any) => ({ ...p, medien: Array.isArray(p.medien) ? p.medien : [], ziele: p.ziele || [] }));
}

/** Legt einen Beitrag an oder aktualisiert ihn samt Zielen. Bereits veröffentlichte Ziele bleiben unangetastet. */
export async function speichereBeitrag(id: string | null, e: BeitragEingabe, userId?: string): Promise<string> {
  const werte = {
    text: e.text,
    link_url: e.linkUrl,
    medien: e.medien,
    status: e.status,
    geplant_am: e.geplantAm ? e.geplantAm.toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  let postId = id;
  if (id) {
    const { error } = await db.from("social_posts").update(werte).eq("id", id);
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await db.from("social_posts").insert({ ...werte, created_by: userId ?? null }).select("id").single();
    if (error) throw new Error(error.message);
    postId = data.id;
  }

  const { data: vorhanden, error: lesefehler } = await db.from("social_post_targets").select("id, account_id, status").eq("post_id", postId);
  if (lesefehler) throw new Error(lesefehler.message);
  const bisher = new Map<string, { id: string; status: ZielStatus }>((vorhanden || []).map((z: any) => [z.account_id, z]));
  const gewuenscht = new Set(e.ziele.map((z) => z.accountId));

  for (const [kontoId, z] of bisher.entries()) {
    if (!gewuenscht.has(kontoId) && z.status !== "veroeffentlicht") {
      const { error } = await db.from("social_post_targets").delete().eq("id", z.id);
      if (error) throw new Error(error.message);
    }
  }
  for (const z of e.ziele) {
    const alt = bisher.get(z.accountId);
    if (alt?.status === "veroeffentlicht") continue;
    if (alt) {
      const { error } = await db.from("social_post_targets")
        .update({ text: z.text, optionen: z.optionen, status: "geplant", fehler: null })
        .eq("id", alt.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("social_post_targets")
        .insert({ post_id: postId, account_id: z.accountId, text: z.text, optionen: z.optionen });
      if (error) throw new Error(error.message);
    }
  }
  return postId as string;
}

export async function loescheBeitrag(id: string): Promise<void> {
  const { error } = await db.from("social_posts").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/** Sendet alle noch offenen Ziele des Beitrags sofort (Beitrag muss den Status «geplant» haben). */
export async function sofortSenden(postId: string): Promise<{ beansprucht: number; veroeffentlicht: number; fehler: number }> {
  return await aufruf({ action: "publish_now", postId }, "Beitrag konnte nicht gesendet werden.");
}

/** Setzt ein fehlgeschlagenes Ziel zurück und sendet es erneut. */
export async function zielErneutVersuchen(postId: string, zielId: string): Promise<void> {
  const { error } = await db.from("social_post_targets").update({ status: "geplant", fehler: null }).eq("id", zielId);
  if (error) throw new Error(error.message);
  const { error: e2 } = await db.from("social_posts").update({ status: "geplant" }).eq("id", postId);
  if (e2) throw new Error(e2.message);
  await sofortSenden(postId);
}

// ── Medien ───────────────────────────────────────────────────────────────

export interface GewaehlteDatei {
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
  file?: File; // nur Web
}

const MAX_BILD_BYTES = 10 * 1024 * 1024;

export async function mediumHochladen(datei: GewaehlteDatei, userId: string): Promise<Medium> {
  const mime = (datei.mimeType || datei.file?.type || "").toLowerCase();
  const typ = mime.startsWith("video/") ? "video" : mime.startsWith("image/") ? "bild" : null;
  if (!typ) throw new Error("Nur Bilder (JPG, PNG, WebP) und Videos (MP4, MOV) sind möglich.");
  const groesse = datei.size ?? datei.file?.size ?? 0;
  if (typ === "video" && groesse > MAX_VIDEO_BYTES) throw new Error("Das Video ist grösser als 64 MB.");
  if (typ === "bild" && groesse > MAX_BILD_BYTES) throw new Error("Das Bild ist grösser als 10 MB.");

  const ext = (datei.name.split(".").pop() || (typ === "video" ? "mp4" : "jpg")).toLowerCase().replace(/[^a-z0-9]/g, "");
  const pfad = `${userId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;

  let inhalt: any;
  if (Platform.OS === "web") {
    inhalt = datei.file ?? (await (await fetch(datei.uri)).blob());
  } else {
    const form = new FormData();
    form.append("", { uri: datei.uri, name: datei.name, type: mime } as any);
    inhalt = form;
  }
  const { error } = await supabase.storage.from("social-media").upload(pfad, inhalt, { contentType: mime, upsert: false });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from("social-media").getPublicUrl(pfad);
  return { url: data.publicUrl, pfad, typ, name: datei.name, groesse };
}

export async function mediumEntfernen(m: Medium): Promise<void> {
  if (m.pfad) await supabase.storage.from("social-media").remove([m.pfad]);
}
