// Anbindung an Facebook (Seiten), LinkedIn und TikTok: Anmeldung (OAuth) und Veröffentlichung.
// Die Schnittstellen-Versionen lassen sich über Secrets anpassen, ohne Code zu ändern:
//   FACEBOOK_GRAPH_VERSION (Standard v23.0), LINKEDIN_API_VERSION (Standard 202606, Format JJJJMM),
//   FACEBOOK_SCOPES, LINKEDIN_SCOPES, TIKTOK_SCOPES.
import { linkedinText, textMitLink, type Medium, type Plattform } from "./social-regeln.ts";

export class PlattformFehler extends Error {
  /** true = die Anmeldung bei der Plattform ist nicht mehr gültig (Konto neu verbinden) */
  abgelaufen: boolean;
  constructor(message: string, abgelaufen = false) {
    super(message);
    this.abgelaufen = abgelaufen;
  }
}

export interface Tokens {
  access_token: string;
  refresh_token?: string | null;
  access_laeuft_ab_am?: string | null;
  refresh_laeuft_ab_am?: string | null;
  scopes?: string | null;
}

export interface VerbundenesKonto {
  extern_id: string;
  typ: string;
  name: string;
  bild_url?: string | null;
  /** Ende der Anmeldung; null = läuft nicht ab */
  laeuft_ab_am: string | null;
  tokens: Tokens;
}

export interface KontoMitTokens {
  id: string;
  plattform: Plattform;
  extern_id: string;
  typ: string;
  name: string;
  tokens: Tokens;
}

export interface Ziel {
  text: string;
  medien: Medium[];
  linkUrl?: string | null;
  optionen: Record<string, unknown>;
}

export interface Ergebnis {
  externId: string;
  url?: string;
}

const env = (n: string) => Deno.env.get(n) || "";
const inSekunden = (s: number) => new Date(Date.now() + s * 1000).toISOString();

async function holeJson(url: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<{ status: number; headers: Headers; body: any }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 300) }; }
    return { status: res.status, headers: res.headers, body };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new PlattformFehler("Zeitüberschreitung bei der Plattform.");
    throw new PlattformFehler(`Plattform nicht erreichbar: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

function formular(werte: Record<string, string | undefined>): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(werte)) if (v !== undefined) p.set(k, v);
  return p;
}

// ═══════════════════════════ Zugangsdaten der Plattform-Apps ═══════════════════════════

const APP_SECRETS: Record<Plattform, [string, string]> = {
  facebook: ["FACEBOOK_APP_ID", "FACEBOOK_APP_SECRET"],
  linkedin: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
  tiktok: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
};

export function appZugang(p: Plattform): { id: string; secret: string } {
  const [idName, secretName] = APP_SECRETS[p];
  const id = env(idName), secret = env(secretName);
  if (!id || !secret) {
    throw new PlattformFehler(`Die App dieser Plattform ist noch nicht eingerichtet: Secrets ${idName} und ${secretName} fehlen (Anleitung: docs/social-media-einrichtung.md).`);
  }
  return { id, secret };
}

// ═══════════════════════════ Anmeldung (OAuth) ═══════════════════════════

const graph = () => `https://graph.facebook.com/${env("FACEBOOK_GRAPH_VERSION") || "v23.0"}`;
const FB_SCOPES = "pages_show_list,pages_manage_posts,pages_read_engagement";
const LI_SCOPES = "openid profile w_member_social";
const TT_SCOPES = "user.info.basic,video.publish";

export function autorisierungsUrl(p: Plattform, state: string, redirectUri: string): string {
  const { id } = appZugang(p);
  if (p === "facebook") {
    const q = formular({ client_id: id, redirect_uri: redirectUri, state, response_type: "code", scope: env("FACEBOOK_SCOPES") || FB_SCOPES });
    return `https://www.facebook.com/${env("FACEBOOK_GRAPH_VERSION") || "v23.0"}/dialog/oauth?${q}`;
  }
  if (p === "linkedin") {
    const q = formular({ response_type: "code", client_id: id, redirect_uri: redirectUri, state, scope: env("LINKEDIN_SCOPES") || LI_SCOPES });
    return `https://www.linkedin.com/oauth/v2/authorization?${q}`;
  }
  const q = formular({ client_key: id, redirect_uri: redirectUri, state, response_type: "code", scope: env("TIKTOK_SCOPES") || TT_SCOPES });
  return `https://www.tiktok.com/v2/auth/authorize/?${q}`;
}

function apiFehlertext(body: any, fallback: string): string {
  return String(
    body?.error?.message || body?.error_description || body?.message ||
      (typeof body?.error === "string" ? body.error : "") || fallback,
  );
}

/** Tauscht den Code gegen Token und liefert alle Konten, die sich damit bedienen lassen. */
export async function verbinde(p: Plattform, code: string, redirectUri: string): Promise<VerbundenesKonto[]> {
  const { id, secret } = appZugang(p);

  if (p === "facebook") {
    const kurz = await holeJson(`${graph()}/oauth/access_token?${formular({ client_id: id, client_secret: secret, redirect_uri: redirectUri, code })}`);
    if (kurz.status >= 400 || !kurz.body?.access_token) throw new PlattformFehler(apiFehlertext(kurz.body, "Facebook hat den Code abgelehnt."));
    // Langlebiges Benutzer-Token: davon abgeleitete Seiten-Token laufen nicht ab
    const lang = await holeJson(`${graph()}/oauth/access_token?${formular({ grant_type: "fb_exchange_token", client_id: id, client_secret: secret, fb_exchange_token: kurz.body.access_token })}`);
    const userToken = lang.body?.access_token || kurz.body.access_token;
    const seiten = await holeJson(`${graph()}/me/accounts?${formular({ fields: "id,name,access_token,picture{url}", limit: "100", access_token: userToken })}`);
    if (seiten.status >= 400) throw new PlattformFehler(apiFehlertext(seiten.body, "Facebook-Seiten konnten nicht geladen werden."));
    const liste: any[] = seiten.body?.data || [];
    if (liste.length === 0) {
      throw new PlattformFehler("Facebook hat keine Seite geliefert. Bei der Anmeldung die gewünschten Seiten auswählen und die Berechtigungen zulassen.");
    }
    return liste.map((s) => ({
      extern_id: String(s.id),
      typ: "seite",
      name: String(s.name),
      bild_url: s.picture?.data?.url ?? null,
      laeuft_ab_am: null,
      tokens: { access_token: String(s.access_token), scopes: env("FACEBOOK_SCOPES") || FB_SCOPES },
    }));
  }

  if (p === "linkedin") {
    const t = await holeJson("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formular({ grant_type: "authorization_code", code, client_id: id, client_secret: secret, redirect_uri: redirectUri }),
    });
    if (t.status >= 400 || !t.body?.access_token) throw new PlattformFehler(apiFehlertext(t.body, "LinkedIn hat den Code abgelehnt."));
    const ablauf = inSekunden(Number(t.body.expires_in) || 5_184_000);
    const tokens: Tokens = {
      access_token: t.body.access_token,
      refresh_token: t.body.refresh_token ?? null,
      access_laeuft_ab_am: ablauf,
      refresh_laeuft_ab_am: t.body.refresh_token_expires_in ? inSekunden(Number(t.body.refresh_token_expires_in)) : null,
      scopes: t.body.scope ?? null,
    };
    const kopf = { Authorization: `Bearer ${tokens.access_token}` };
    const ich = await holeJson("https://api.linkedin.com/v2/userinfo", { headers: kopf });
    if (ich.status >= 400 || !ich.body?.sub) throw new PlattformFehler(apiFehlertext(ich.body, "LinkedIn-Profil konnte nicht gelesen werden."));
    const konten: VerbundenesKonto[] = [{
      extern_id: `urn:li:person:${ich.body.sub}`,
      typ: "profil",
      name: String(ich.body.name || `${ich.body.given_name ?? ""} ${ich.body.family_name ?? ""}`.trim() || "LinkedIn-Profil"),
      bild_url: ich.body.picture ?? null,
      laeuft_ab_am: ablauf,
      tokens,
    }];
    // Firmenseiten nur, wenn der Zugriff dafür freigegeben wurde (Community Management API)
    if ((tokens.scopes || "").includes("w_organization_social")) {
      try {
        const acl = await holeJson("https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED", { headers: linkedinKopf(tokens.access_token) });
        for (const e of acl.body?.elements || []) {
          const urn = String(e.organization || "");
          const orgId = urn.split(":").pop();
          if (!orgId) continue;
          const org = await holeJson(`https://api.linkedin.com/rest/organizations/${orgId}`, { headers: linkedinKopf(tokens.access_token) });
          konten.push({
            extern_id: urn, typ: "organisation", name: String(org.body?.localizedName || `Organisation ${orgId}`),
            bild_url: null, laeuft_ab_am: ablauf, tokens,
          });
        }
      } catch { /* Firmenseiten sind optional */ }
    }
    return konten;
  }

  // TikTok
  const t = await holeJson("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" },
    body: formular({ client_key: id, client_secret: secret, code, grant_type: "authorization_code", redirect_uri: redirectUri }),
  });
  if (t.status >= 400 || !t.body?.access_token) throw new PlattformFehler(apiFehlertext(t.body, "TikTok hat den Code abgelehnt."));
  const tokens: Tokens = {
    access_token: t.body.access_token,
    refresh_token: t.body.refresh_token ?? null,
    access_laeuft_ab_am: inSekunden(Number(t.body.expires_in) || 86_400),
    refresh_laeuft_ab_am: inSekunden(Number(t.body.refresh_expires_in) || 31_536_000),
    scopes: t.body.scope ?? null,
  };
  const ich = await holeJson("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const u = ich.body?.data?.user;
  return [{
    extern_id: String(u?.open_id || t.body.open_id),
    typ: "creator",
    name: String(u?.display_name || "TikTok-Konto"),
    bild_url: u?.avatar_url ?? null,
    // Die Anmeldung bleibt gültig, solange der Refresh-Token gilt (bis zu 1 Jahr)
    laeuft_ab_am: tokens.refresh_laeuft_ab_am ?? null,
    tokens,
  }];
}

// ═══════════════════════════ Veröffentlichen ═══════════════════════════

export async function veroeffentliche(
  konto: KontoMitTokens,
  ziel: Ziel,
  tokensSpeichern: (t: Tokens) => Promise<void>,
): Promise<Ergebnis> {
  if (konto.plattform === "facebook") return facebookPosten(konto, ziel);
  if (konto.plattform === "linkedin") return linkedinPosten(konto, ziel);
  return await tiktokPosten(konto, ziel, tokensSpeichern);
}

// ── Facebook ────────────────────────────────────────────────────────────

async function fbPost(pfad: string, werte: Record<string, string | undefined>, token: string): Promise<any> {
  const r = await holeJson(`${graph()}${pfad}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formular({ ...werte, access_token: token }),
  });
  if (r.status >= 400 || r.body?.error) {
    const e = r.body?.error;
    throw new PlattformFehler(`Facebook: ${e?.message || "Beitrag abgelehnt."}`, e?.code === 190);
  }
  return r.body;
}

async function facebookPosten(k: KontoMitTokens, z: Ziel): Promise<Ergebnis> {
  const token = k.tokens.access_token;
  const bilder = z.medien.filter((m) => m.typ === "bild");
  const video = z.medien.find((m) => m.typ === "video");
  const text = textMitLink(z.text, z.linkUrl, z.medien.length > 0);

  if (video) {
    const r = await fbPost(`/${k.extern_id}/videos`, { file_url: video.url, description: text }, token);
    return { externId: String(r.id), url: `https://www.facebook.com/watch/?v=${r.id}` };
  }
  if (bilder.length === 1) {
    const r = await fbPost(`/${k.extern_id}/photos`, { url: bilder[0].url, caption: text }, token);
    const id = String(r.post_id || r.id);
    return { externId: id, url: `https://www.facebook.com/${id}` };
  }
  if (bilder.length > 1) {
    const ids: string[] = [];
    for (const b of bilder) {
      const r = await fbPost(`/${k.extern_id}/photos`, { url: b.url, published: "false" }, token);
      ids.push(String(r.id));
    }
    const werte: Record<string, string> = { message: text };
    ids.forEach((id, i) => { werte[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id }); });
    const r = await fbPost(`/${k.extern_id}/feed`, werte, token);
    return { externId: String(r.id), url: `https://www.facebook.com/${r.id}` };
  }
  const r = await fbPost(`/${k.extern_id}/feed`, { message: text, link: z.linkUrl || undefined }, token);
  return { externId: String(r.id), url: `https://www.facebook.com/${r.id}` };
}

// ── LinkedIn ────────────────────────────────────────────────────────────

function linkedinKopf(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "LinkedIn-Version": env("LINKEDIN_API_VERSION") || "202606",
    "X-Restli-Protocol-Version": "2.0.0",
    "Content-Type": "application/json",
  };
}

function linkedinFehler(r: { status: number; body: any }, was: string): PlattformFehler {
  const text = r.body?.message || r.body?.error_description || `${was} (HTTP ${r.status})`;
  return new PlattformFehler(`LinkedIn: ${text}`, r.status === 401);
}

async function linkedinBildHochladen(k: KontoMitTokens, bild: Medium): Promise<string> {
  const kopf = linkedinKopf(k.tokens.access_token);
  const init = await holeJson("https://api.linkedin.com/rest/images?action=initializeUpload", {
    method: "POST", headers: kopf, body: JSON.stringify({ initializeUploadRequest: { owner: k.extern_id } }),
  });
  const wert = init.body?.value;
  if (init.status >= 400 || !wert?.uploadUrl) throw linkedinFehler(init, "Bild-Upload konnte nicht gestartet werden");
  const datei = await fetch(bild.url);
  if (!datei.ok) throw new PlattformFehler("Das Bild konnte nicht aus dem Speicher geladen werden.");
  const bytes = new Uint8Array(await datei.arrayBuffer());
  const up = await fetch(wert.uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${k.tokens.access_token}` }, body: bytes });
  if (!up.ok) throw new PlattformFehler(`LinkedIn: Bild-Upload fehlgeschlagen (HTTP ${up.status}).`, up.status === 401);
  return String(wert.image);
}

async function linkedinPosten(k: KontoMitTokens, z: Ziel): Promise<Ergebnis> {
  const bilder = z.medien.filter((m) => m.typ === "bild");
  const text = textMitLink(z.text, z.linkUrl, z.medien.length > 0);
  const body: Record<string, unknown> = {
    author: k.extern_id,
    commentary: linkedinText(text),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  };
  if (bilder.length > 0) {
    const urns: string[] = [];
    for (const b of bilder) urns.push(await linkedinBildHochladen(k, b));
    body.content = urns.length === 1
      ? { media: { id: urns[0] } }
      : { multiImage: { images: urns.map((id) => ({ id })) } };
  } else if (z.linkUrl) {
    let titel = z.linkUrl;
    try { titel = new URL(z.linkUrl).hostname.replace(/^www\./, ""); } catch { /* Adresse als Titel */ }
    body.content = { article: { source: z.linkUrl, title: titel } };
  }
  const r = await holeJson("https://api.linkedin.com/rest/posts", { method: "POST", headers: linkedinKopf(k.tokens.access_token), body: JSON.stringify(body) });
  if (r.status >= 400) throw linkedinFehler(r, "Beitrag abgelehnt");
  const urn = r.headers.get("x-restli-id") || r.headers.get("x-linkedin-id") || "";
  return { externId: urn || "unbekannt", url: urn ? `https://www.linkedin.com/feed/update/${urn}/` : undefined };
}

// ── TikTok ──────────────────────────────────────────────────────────────

const TIKTOK = "https://open.tiktokapis.com";

async function tiktokTokenFrisch(k: KontoMitTokens, speichern: (t: Tokens) => Promise<void>): Promise<string> {
  const ab = k.tokens.access_laeuft_ab_am ? new Date(k.tokens.access_laeuft_ab_am).getTime() : 0;
  if (ab - Date.now() > 5 * 60_000) return k.tokens.access_token;
  if (!k.tokens.refresh_token) throw new PlattformFehler("TikTok: Anmeldung abgelaufen. Bitte das Konto neu verbinden.", true);
  const { id, secret } = appZugang("tiktok");
  const r = await holeJson(`${TIKTOK}/v2/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" },
    body: formular({ client_key: id, client_secret: secret, grant_type: "refresh_token", refresh_token: k.tokens.refresh_token }),
  });
  if (r.status >= 400 || !r.body?.access_token) {
    throw new PlattformFehler(`TikTok: Anmeldung konnte nicht erneuert werden (${apiFehlertext(r.body, "unbekannt")}). Bitte das Konto neu verbinden.`, true);
  }
  const neu: Tokens = {
    access_token: r.body.access_token,
    refresh_token: r.body.refresh_token ?? k.tokens.refresh_token,
    access_laeuft_ab_am: inSekunden(Number(r.body.expires_in) || 86_400),
    refresh_laeuft_ab_am: r.body.refresh_expires_in ? inSekunden(Number(r.body.refresh_expires_in)) : k.tokens.refresh_laeuft_ab_am ?? null,
    scopes: r.body.scope ?? k.tokens.scopes ?? null,
  };
  await speichern(neu);
  k.tokens = neu;
  return neu.access_token;
}

function tiktokFehler(r: { status: number; body: any }, was: string): PlattformFehler {
  const e = r.body?.error;
  const text = e?.message || `${was} (HTTP ${r.status})`;
  const code = String(e?.code || "");
  return new PlattformFehler(`TikTok: ${text}`, code === "access_token_invalid" || code === "scope_not_authorized" || r.status === 401);
}

async function tiktokPosten(k: KontoMitTokens, z: Ziel, speichern: (t: Tokens) => Promise<void>): Promise<Ergebnis> {
  const video = z.medien.find((m) => m.typ === "video");
  if (!video) throw new PlattformFehler("TikTok braucht ein Video.");
  const token = await tiktokTokenFrisch(k, speichern);
  const kopf = { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" };

  // Erlaubte Sichtbarkeit: Solange die TikTok-App nicht geprüft ist, sind nur private Beiträge erlaubt.
  const info = await holeJson(`${TIKTOK}/v2/post/publish/creator_info/query/`, { method: "POST", headers: kopf, body: "{}" });
  if (info.status >= 400 || (info.body?.error?.code && info.body.error.code !== "ok")) throw tiktokFehler(info, "Konto-Infos nicht lesbar");
  const erlaubt: string[] = info.body?.data?.privacy_level_options || [];
  const gewuenscht = String(z.optionen?.sichtbarkeit || "SELF_ONLY");
  if (erlaubt.length > 0 && !erlaubt.includes(gewuenscht)) {
    throw new PlattformFehler(`TikTok erlaubt für dieses Konto nur: ${erlaubt.join(", ")}. Solange die TikTok-App nicht von TikTok geprüft ist, sind nur private Beiträge (SELF_ONLY) möglich.`);
  }

  const datei = await fetch(video.url);
  if (!datei.ok) throw new PlattformFehler("Das Video konnte nicht aus dem Speicher geladen werden.");
  const bytes = new Uint8Array(await datei.arrayBuffer());
  if (bytes.byteLength > 64 * 1024 * 1024) throw new PlattformFehler("Das Video ist grösser als 64 MB.");

  const init = await holeJson(`${TIKTOK}/v2/post/publish/video/init/`, {
    method: "POST", headers: kopf,
    body: JSON.stringify({
      post_info: { title: z.text.slice(0, 2200), privacy_level: gewuenscht, disable_duet: false, disable_comment: false, disable_stitch: false },
      source_info: { source: "FILE_UPLOAD", video_size: bytes.byteLength, chunk_size: bytes.byteLength, total_chunk_count: 1 },
    }),
  }, 30_000);
  if (init.status >= 400 || (init.body?.error?.code && init.body.error.code !== "ok")) throw tiktokFehler(init, "Beitrag abgelehnt");
  const publishId: string = init.body?.data?.publish_id;
  const uploadUrl: string = init.body?.data?.upload_url;
  if (!publishId || !uploadUrl) throw new PlattformFehler("TikTok hat keine Upload-Adresse geliefert.");

  const up = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": video.name?.toLowerCase().endsWith(".mov") ? "video/quicktime" : "video/mp4",
      "Content-Range": `bytes 0-${bytes.byteLength - 1}/${bytes.byteLength}`,
    },
    body: bytes,
  });
  if (!up.ok) throw new PlattformFehler(`TikTok: Video-Upload fehlgeschlagen (HTTP ${up.status}).`);

  // Verarbeitung abwarten (kurz): TikTok verarbeitet das Video danach asynchron
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const st = await holeJson(`${TIKTOK}/v2/post/publish/status/fetch/`, { method: "POST", headers: kopf, body: JSON.stringify({ publish_id: publishId }) }, 20_000);
    const s = st.body?.data?.status;
    if (s === "FAILED") throw new PlattformFehler(`TikTok: ${st.body?.data?.fail_reason || "Verarbeitung fehlgeschlagen."}`);
    if (s === "PUBLISH_COMPLETE") {
      const postId = st.body?.data?.publicaly_available_post_id?.[0];
      return { externId: String(postId || publishId), url: postId ? `https://www.tiktok.com/@/video/${postId}` : undefined };
    }
  }
  // Noch in Verarbeitung: Das Video ist übermittelt; TikTok schliesst es selbständig ab.
  return { externId: publishId };
}
