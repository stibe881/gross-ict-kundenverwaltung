import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const secrets: Record<string, string> = {
  FACEBOOK_APP_ID: "fbid", FACEBOOK_APP_SECRET: "fbsecret",
  LINKEDIN_CLIENT_ID: "liid", LINKEDIN_CLIENT_SECRET: "lisecret",
  TIKTOK_CLIENT_KEY: "ttkey", TIKTOK_CLIENT_SECRET: "ttsecret",
};
(globalThis as any).Deno = { env: { get: (k: string) => secrets[k] } };

const P = await import("../supabase/functions/_shared/social-plattformen");

interface Aufruf { url: string; method: string; headers: Record<string, string>; body: any }
let aufrufe: Aufruf[] = [];
let antworten: ((a: Aufruf) => Response)[] = [];

function antwort(body: unknown, init: ResponseInit = {}): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, ...init });
}

beforeEach(() => {
  aufrufe = []; antworten = [];
  vi.stubGlobal("fetch", async (url: any, init: any = {}) => {
    const h: Record<string, string> = {};
    new Headers(init.headers || {}).forEach((v, k) => (h[k.toLowerCase()] = v));
    const b = init.body;
    const a: Aufruf = {
      url: String(url), method: init.method || "GET", headers: h,
      body: b instanceof URLSearchParams ? Object.fromEntries(b) : typeof b === "string" ? (b.startsWith("{") ? JSON.parse(b) : b) : b,
    };
    aufrufe.push(a);
    const f = antworten.shift();
    if (!f) throw new Error(`Unerwartete Anfrage: ${a.method} ${a.url}`);
    return f(a);
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const fb = { id: "k1", plattform: "facebook", extern_id: "PAGE1", typ: "seite", name: "Seite", tokens: { access_token: "FBTOKEN" } } as any;
const li = { id: "k2", plattform: "linkedin", extern_id: "urn:li:person:abc", typ: "profil", name: "Stefan", tokens: { access_token: "LITOKEN" } } as any;
const tt = (t: any = {}) => ({ id: "k3", plattform: "tiktok", extern_id: "open1", typ: "creator", name: "TT", tokens: { access_token: "TTOKEN", refresh_token: "TREFRESH", access_laeuft_ab_am: new Date(Date.now() + 3_600_000).toISOString(), ...t } }) as any;
const bild = (n: number) => ({ url: `https://s/${n}.jpg`, typ: "bild" as const });
const noop = async () => {};

describe("Anmeldung", () => {
  it("baut die Anmelde-Adressen", () => {
    const f = new URL(P.autorisierungsUrl("facebook", "S", "https://x/cb"));
    expect(f.hostname).toBe("www.facebook.com");
    expect(f.searchParams.get("client_id")).toBe("fbid");
    expect(f.searchParams.get("scope")).toContain("pages_manage_posts");
    expect(f.searchParams.get("state")).toBe("S");
    const l = new URL(P.autorisierungsUrl("linkedin", "S", "https://x/cb"));
    expect(l.searchParams.get("scope")).toBe("openid profile w_member_social");
    const t = new URL(P.autorisierungsUrl("tiktok", "S", "https://x/cb"));
    expect(t.searchParams.get("client_key")).toBe("ttkey");
    expect(t.searchParams.get("scope")).toBe("user.info.basic,video.publish");
  });
  it("meldet fehlende Secrets verständlich", () => {
    const alt = secrets.TIKTOK_CLIENT_KEY; delete secrets.TIKTOK_CLIENT_KEY;
    expect(() => P.autorisierungsUrl("tiktok", "S", "https://x")).toThrow(/TIKTOK_CLIENT_KEY/);
    secrets.TIKTOK_CLIENT_KEY = alt;
  });
  it("Facebook: tauscht den Code, holt Seiten mit eigenem Token", async () => {
    antworten.push(() => antwort({ access_token: "kurz" }), () => antwort({ access_token: "lang" }),
      () => antwort({ data: [{ id: "1", name: "Gross ICT", access_token: "PAGETOKEN", picture: { data: { url: "https://p" } } }] }));
    const k = await P.verbinde("facebook", "CODE", "https://x/cb");
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ extern_id: "1", typ: "seite", name: "Gross ICT", laeuft_ab_am: null, tokens: { access_token: "PAGETOKEN" } });
    expect(aufrufe[0].url).toContain("code=CODE");
    expect(aufrufe[1].url).toContain("grant_type=fb_exchange_token");
    expect(aufrufe[2].url).toContain("access_token=lang");
  });
  it("Facebook ohne Seiten: klare Meldung", async () => {
    antworten.push(() => antwort({ access_token: "a" }), () => antwort({ access_token: "b" }), () => antwort({ data: [] }));
    await expect(P.verbinde("facebook", "C", "https://x")).rejects.toThrow(/keine Seite/);
  });
  it("LinkedIn: Profil als urn, Ablauf aus expires_in", async () => {
    antworten.push(
      () => antwort({ access_token: "LT", expires_in: 5184000, scope: "openid,profile,w_member_social" }),
      () => antwort({ sub: "abc123", name: "Stefan Gross", picture: "https://pic" }),
    );
    const k = await P.verbinde("linkedin", "C", "https://x");
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ extern_id: "urn:li:person:abc123", typ: "profil", name: "Stefan Gross" });
    expect(Math.round((new Date(k[0].laeuft_ab_am!).getTime() - Date.now()) / 86_400_000)).toBe(60);
  });
  it("TikTok: open_id und Anzeigename", async () => {
    antworten.push(
      () => antwort({ access_token: "TT", refresh_token: "TR", expires_in: 86400, refresh_expires_in: 31536000, open_id: "o1", scope: "user.info.basic,video.publish" }),
      () => antwort({ data: { user: { open_id: "o1", display_name: "Gross ICT" } } }),
    );
    const k = await P.verbinde("tiktok", "C", "https://x");
    expect(k[0]).toMatchObject({ extern_id: "o1", name: "Gross ICT", tokens: { refresh_token: "TR" } });
    expect(aufrufe[0].body).toMatchObject({ client_key: "ttkey", grant_type: "authorization_code", code: "C" });
  });
  it("Fehlermeldung der Plattform kommt an", async () => {
    antworten.push(() => antwort({ error: { message: "Code abgelaufen" } }, { status: 400 }));
    await expect(P.verbinde("facebook", "C", "https://x")).rejects.toThrow(/Code abgelaufen/);
  });
});

describe("Facebook veröffentlichen", () => {
  it("Text mit Link als Vorschaukarte", async () => {
    antworten.push(() => antwort({ id: "PAGE1_99" }));
    const r = await P.veroeffentliche(fb, { text: "Hallo", medien: [], linkUrl: "https://gross-ict.ch", optionen: {} }, noop);
    expect(aufrufe[0].url).toMatch(/\/PAGE1\/feed$/);
    expect(aufrufe[0].body).toMatchObject({ message: "Hallo", link: "https://gross-ict.ch", access_token: "FBTOKEN" });
    expect(r).toEqual({ externId: "PAGE1_99", url: "https://www.facebook.com/PAGE1_99" });
  });
  it("ein Bild als Foto-Beitrag, Link wandert in den Text", async () => {
    antworten.push(() => antwort({ id: "7", post_id: "PAGE1_7" }));
    await P.veroeffentliche(fb, { text: "Neu", medien: [bild(1)], linkUrl: "https://a.ch", optionen: {} }, noop);
    expect(aufrufe[0].url).toMatch(/\/PAGE1\/photos$/);
    expect(aufrufe[0].body).toMatchObject({ url: "https://s/1.jpg", caption: "Neu\n\nhttps://a.ch" });
  });
  it("mehrere Bilder: erst unveröffentlicht hochladen, dann ein Beitrag", async () => {
    antworten.push(() => antwort({ id: "p1" }), () => antwort({ id: "p2" }), () => antwort({ id: "PAGE1_5" }));
    await P.veroeffentliche(fb, { text: "Galerie", medien: [bild(1), bild(2)], optionen: {} }, noop);
    expect(aufrufe[0].body).toMatchObject({ published: "false" });
    expect(aufrufe[2].url).toMatch(/\/PAGE1\/feed$/);
    expect(aufrufe[2].body["attached_media[0]"]).toBe(JSON.stringify({ media_fbid: "p1" }));
    expect(aufrufe[2].body["attached_media[1]"]).toBe(JSON.stringify({ media_fbid: "p2" }));
  });
  it("Fehlercode 190 markiert die Anmeldung als abgelaufen", async () => {
    antworten.push(() => antwort({ error: { message: "Invalid OAuth access token.", code: 190 } }, { status: 400 }));
    const e = await P.veroeffentliche(fb, { text: "x", medien: [], optionen: {} }, noop).catch((x) => x);
    expect(e).toBeInstanceOf(P.PlattformFehler);
    expect(e.abgelaufen).toBe(true);
    expect(e.message).toMatch(/Invalid OAuth/);
  });
});

describe("LinkedIn veröffentlichen", () => {
  it("maskiert Sonderzeichen, setzt Version und Autor", async () => {
    antworten.push(() => antwort("", { status: 201, headers: { "x-restli-id": "urn:li:share:123" } }));
    const r = await P.veroeffentliche(li, { text: "Preis (CHF 8'500) #web", medien: [], optionen: {} }, noop);
    const a = aufrufe[0];
    expect(a.url).toBe("https://api.linkedin.com/rest/posts");
    expect(a.headers["linkedin-version"]).toMatch(/^\d{6}$/);
    expect(a.headers["x-restli-protocol-version"]).toBe("2.0.0");
    expect(a.headers.authorization).toBe("Bearer LITOKEN");
    expect(a.body.author).toBe("urn:li:person:abc");
    expect(a.body.commentary).toBe("Preis \\(CHF 8'500\\) \\#web");
    expect(a.body.lifecycleState).toBe("PUBLISHED");
    expect(a.body.content).toBeUndefined();
    expect(r).toEqual({ externId: "urn:li:share:123", url: "https://www.linkedin.com/feed/update/urn:li:share:123/" });
  });
  it("Link ohne Bild wird zur Artikel-Karte", async () => {
    antworten.push(() => antwort("", { status: 201, headers: { "x-restli-id": "urn:li:share:1" } }));
    await P.veroeffentliche(li, { text: "Lesen", medien: [], linkUrl: "https://www.gross-ict.ch/blog", optionen: {} }, noop);
    expect(aufrufe[0].body.content).toEqual({ article: { source: "https://www.gross-ict.ch/blog", title: "gross-ict.ch" } });
  });
  it("Bild: erst Upload anfordern, Bytes senden, dann posten", async () => {
    antworten.push(
      () => antwort({ value: { uploadUrl: "https://upload/li", image: "urn:li:image:IMG1" } }),
      () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),   // Bild aus dem Speicher
      () => new Response(null, { status: 201 }),                          // PUT
      () => antwort("", { status: 201, headers: { "x-restli-id": "urn:li:share:9" } }),
    );
    await P.veroeffentliche(li, { text: "Bild", medien: [bild(1)], optionen: {} }, noop);
    expect(aufrufe[0].url).toContain("/rest/images?action=initializeUpload");
    expect(aufrufe[0].body.initializeUploadRequest.owner).toBe("urn:li:person:abc");
    expect(aufrufe[2]).toMatchObject({ url: "https://upload/li", method: "PUT" });
    expect(aufrufe[3].body.content).toEqual({ media: { id: "urn:li:image:IMG1" } });
  });
  it("401 = Anmeldung abgelaufen", async () => {
    antworten.push(() => antwort({ message: "The token used in the request has expired" }, { status: 401 }));
    const e = await P.veroeffentliche(li, { text: "x", medien: [], optionen: {} }, noop).catch((x) => x);
    expect(e.abgelaufen).toBe(true);
  });
});

describe("TikTok veröffentlichen", () => {
  const video = { url: "https://s/v.mp4", typ: "video" as const, name: "v.mp4" };

  it("lädt das Video hoch und wartet auf die Veröffentlichung", async () => {
    vi.useFakeTimers();
    antworten.push(
      () => antwort({ data: { privacy_level_options: ["SELF_ONLY"] }, error: { code: "ok" } }),
      () => new Response(new Uint8Array(1000), { status: 200 }),
      () => antwort({ data: { publish_id: "PUB1", upload_url: "https://upload/tt" }, error: { code: "ok" } }),
      () => new Response(null, { status: 201 }),
      () => antwort({ data: { status: "PROCESSING_UPLOAD" }, error: { code: "ok" } }),
      () => antwort({ data: { status: "PUBLISH_COMPLETE", publicaly_available_post_id: ["555"] }, error: { code: "ok" } }),
    );
    const p = P.veroeffentliche(tt(), { text: "Clip", medien: [video], optionen: {} }, noop);
    await vi.advanceTimersByTimeAsync(15_000);
    const r = await p;
    expect(r.externId).toBe("555");
    const init = aufrufe[2];
    expect(init.body.post_info).toMatchObject({ title: "Clip", privacy_level: "SELF_ONLY" });
    expect(init.body.source_info).toEqual({ source: "FILE_UPLOAD", video_size: 1000, chunk_size: 1000, total_chunk_count: 1 });
    expect(aufrufe[3].headers["content-range"]).toBe("bytes 0-999/1000");
    expect(init.headers.authorization).toBe("Bearer TTOKEN");
  });

  it("erneuert einen abgelaufenen Zugangsschlüssel und speichert ihn", async () => {
    const gespeichert: any[] = [];
    antworten.push(
      () => antwort({ access_token: "NEU", refresh_token: "NEUR", expires_in: 86400, refresh_expires_in: 31536000 }),
      () => antwort({ data: { privacy_level_options: ["SELF_ONLY"] }, error: { code: "ok" } }),
    );
    // bricht nach der Rechteprüfung ab (Videoabruf nicht vorbereitet) — uns interessiert nur die Erneuerung
    await P.veroeffentliche(tt({ access_laeuft_ab_am: new Date(Date.now() - 1000).toISOString() }),
      { text: "x", medien: [video], optionen: {} }, async (t) => { gespeichert.push(t); }).catch(() => {});
    expect(aufrufe[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "TREFRESH" });
    expect(gespeichert[0]).toMatchObject({ access_token: "NEU", refresh_token: "NEUR" });
    expect(aufrufe[1].headers.authorization).toBe("Bearer NEU");
  });

  it("verweigert öffentliche Beiträge, solange TikTok sie nicht erlaubt", async () => {
    antworten.push(() => antwort({ data: { privacy_level_options: ["SELF_ONLY"] }, error: { code: "ok" } }));
    await expect(P.veroeffentliche(tt(), { text: "x", medien: [video], optionen: { sichtbarkeit: "PUBLIC_TO_EVERYONE" } }, noop))
      .rejects.toThrow(/nur: SELF_ONLY/);
  });

  it("ohne gültigen Refresh-Token: Konto neu verbinden", async () => {
    const e = await P.veroeffentliche(tt({ refresh_token: null, access_laeuft_ab_am: new Date(Date.now() - 1000).toISOString() }),
      { text: "x", medien: [video], optionen: {} }, noop).catch((x) => x);
    expect(e.abgelaufen).toBe(true);
  });

  it("verlangt ein Video", async () => {
    await expect(P.veroeffentliche(tt(), { text: "x", medien: [], optionen: {} }, noop)).rejects.toThrow(/Video/);
  });
});
