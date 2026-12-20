// Kopie von lib/social-regeln.ts (die App darf nicht aus supabase/ importieren und die
// Functions nicht aus lib/). tests/social-regeln.test.ts prüft, dass beide gleich entscheiden.
// Nur Regeln ohne Deno-/Netzwerkzugriff.

export type Plattform = "facebook" | "linkedin" | "tiktok";
export type MedienTyp = "bild" | "video";

export interface Medium {
  url: string;
  pfad?: string;
  typ: MedienTyp;
  name?: string;
  groesse?: number;
}

export interface PlattformInfo {
  label: string;
  kurz: string;
  maxZeichen: number;
  maxBilder: number;
  video: boolean;
  /** TikTok veröffentlicht nur Videos */
  nurVideo: boolean;
}

export const PLATTFORMEN: Record<Plattform, PlattformInfo> = {
  facebook: { label: "Facebook", kurz: "FB", maxZeichen: 63206, maxBilder: 10, video: true, nurVideo: false },
  linkedin: { label: "LinkedIn", kurz: "IN", maxZeichen: 3000, maxBilder: 9, video: false, nurVideo: false },
  tiktok: { label: "TikTok", kurz: "TT", maxZeichen: 2200, maxBilder: 0, video: true, nurVideo: true },
};

export const MAX_VIDEO_BYTES = 64 * 1024 * 1024; // TikTok-Upload läuft über die Edge Function (Speichergrenze)

export interface ZielEingabe {
  plattform: Plattform;
  text: string;
  medien: Medium[];
  linkUrl?: string | null;
}

/** Liefert alle Gründe, warum der Beitrag auf dieser Plattform nicht gesendet werden kann (leer = in Ordnung). */
export function pruefeZiel(z: ZielEingabe): string[] {
  const info = PLATTFORMEN[z.plattform];
  const probleme: string[] = [];
  const text = (z.text || "").trim();
  const bilder = z.medien.filter((m) => m.typ === "bild");
  const videos = z.medien.filter((m) => m.typ === "video");

  if (info.nurVideo) {
    if (videos.length !== 1) probleme.push(`${info.label} braucht genau ein Video.`);
    if (bilder.length > 0) probleme.push(`${info.label} nimmt über diese Schnittstelle keine Bilder an.`);
  } else {
    if (!text && z.medien.length === 0) probleme.push(`${info.label}: Text oder Bild fehlt.`);
    if (videos.length > 0 && !info.video) probleme.push(`${info.label}: Videos werden hier noch nicht unterstützt.`);
    if (videos.length > 1) probleme.push(`${info.label}: höchstens ein Video.`);
    if (videos.length > 0 && bilder.length > 0) probleme.push(`${info.label}: Bilder und Video lassen sich nicht mischen.`);
    if (bilder.length > info.maxBilder) probleme.push(`${info.label}: höchstens ${info.maxBilder} Bilder.`);
  }
  if (text.length > info.maxZeichen) {
    probleme.push(`${info.label}: ${text.length - info.maxZeichen} Zeichen zu lang (max. ${info.maxZeichen}).`);
  }
  if (z.linkUrl && !/^https?:\/\/\S+$/i.test(z.linkUrl.trim())) probleme.push("Der Link muss mit https:// beginnen.");
  return probleme;
}

export type ZielStatus = "geplant" | "wird_gesendet" | "veroeffentlicht" | "fehler";
export type GesamtStatus = "entwurf" | "geplant" | "in_arbeit" | "veroeffentlicht" | "teilweise" | "fehler";

/** Gesamtzustand eines Beitrags aus dem Zustand seiner Ziele. */
export function gesamtStatus(postStatus: "entwurf" | "geplant", ziele: { status: ZielStatus }[]): GesamtStatus {
  if (postStatus === "entwurf") return "entwurf";
  if (ziele.length === 0) return "entwurf";
  const n = (s: ZielStatus) => ziele.filter((z) => z.status === s).length;
  if (n("wird_gesendet") > 0) return "in_arbeit";
  if (n("geplant") > 0) return n("veroeffentlicht") + n("fehler") > 0 ? "in_arbeit" : "geplant";
  if (n("veroeffentlicht") === ziele.length) return "veroeffentlicht";
  if (n("fehler") === ziele.length) return "fehler";
  return "teilweise";
}

export const GESAMT_STATUS_TEXT: Record<GesamtStatus, string> = {
  entwurf: "Entwurf",
  geplant: "Geplant",
  in_arbeit: "Wird gesendet",
  veroeffentlicht: "Veröffentlicht",
  teilweise: "Teilweise veröffentlicht",
  fehler: "Fehlgeschlagen",
};

export type KontoZustand = "ok" | "bald" | "abgelaufen";

/** Wie lange die Anmeldung bei der Plattform noch gilt. */
export function kontoZustand(k: { status: string; laeuft_ab_am?: string | null }, jetzt: Date = new Date()): { zustand: KontoZustand; tage?: number } {
  if (k.status !== "verbunden") return { zustand: "abgelaufen" };
  if (!k.laeuft_ab_am) return { zustand: "ok" };
  const ms = new Date(k.laeuft_ab_am).getTime() - jetzt.getTime();
  if (ms <= 0) return { zustand: "abgelaufen" };
  const tage = Math.ceil(ms / 86_400_000);
  return { zustand: tage <= 7 ? "bald" : "ok", tage };
}

// ── Datum und Uhrzeit (Schweizer Schreibweise) ───────────────────────────

/** «24.12.2026» + «09:30» → Date in Ortszeit; null bei ungültiger Eingabe. */
export function parseDatumZeit(datum: string, zeit: string): Date | null {
  const d = datum.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  const t = zeit.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!d || !t) return null;
  const [tag, monat, jahr] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [std, min] = [Number(t[1]), Number(t[2])];
  if (monat < 1 || monat > 12 || tag < 1 || tag > 31 || std > 23 || min > 59) return null;
  const r = new Date(jahr, monat - 1, tag, std, min, 0, 0);
  // Überlauf (31.02. → 03.03.) erkennen
  return r.getFullYear() === jahr && r.getMonth() === monat - 1 && r.getDate() === tag ? r : null;
}

const zwei = (n: number) => String(n).padStart(2, "0");
export const formatDatum = (d: Date) => `${zwei(d.getDate())}.${zwei(d.getMonth() + 1)}.${d.getFullYear()}`;
export const formatZeit = (d: Date) => `${zwei(d.getHours())}:${zwei(d.getMinutes())}`;

/** Erste Zeile des Texts, gekürzt — für die Listenansicht. */
export function vorschauText(text: string, max = 90): string {
  const z = (text || "").replace(/\s+/g, " ").trim();
  return z.length > max ? z.slice(0, max - 1).trimEnd() + "…" : z;
}

// ── Nur serverseitig ─────────────────────────────────────────────────────

/**
 * LinkedIn liest den Beitragstext im «Little Text Format»: Zeichen wie ( ) [ ] { } < > @ | ~ _ * # \
 * würden sonst als Markup gedeutet und den Text abschneiden. Sie werden mit \ maskiert.
 */
export function linkedinText(text: string): string {
  return text.replace(/[\\|{}@\[\]()<>#*_~]/g, (c) => "\\" + c);
}

/** Text des Ziels: eigener Text, sonst der des Beitrags; Link nur anhängen, wenn er nicht als Vorschaukarte dient. */
export function zielText(postText: string, zielTextOrNull: string | null | undefined): string {
  return (zielTextOrNull != null && zielTextOrNull.trim() !== "" ? zielTextOrNull : postText).trim();
}

/** Mit Medien gibt es keine Link-Vorschaukarte; der Link wandert dann in den Text. */
export function textMitLink(text: string, linkUrl: string | null | undefined, hatMedien: boolean): string {
  if (!linkUrl || !hatMedien) return text;
  return text ? `${text}\n\n${linkUrl}` : linkUrl;
}
