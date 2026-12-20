import { describe, expect, it } from "vitest";
import * as App from "../lib/social-regeln";
import * as Edge from "../supabase/functions/_shared/social-regeln";

const bild = (n = 1) => Array.from({ length: n }, (_, i) => ({ url: `https://x/${i}.jpg`, typ: "bild" as const }));
const video = { url: "https://x/v.mp4", typ: "video" as const };

describe("pruefeZiel", () => {
  it("Facebook: Text allein genügt, Leeres nicht", () => {
    expect(App.pruefeZiel({ plattform: "facebook", text: "Hallo", medien: [] })).toEqual([]);
    expect(App.pruefeZiel({ plattform: "facebook", text: "  ", medien: [] })).toHaveLength(1);
  });
  it("Facebook: Bilder und Video nicht mischen, höchstens 10 Bilder", () => {
    expect(App.pruefeZiel({ plattform: "facebook", text: "x", medien: [...bild(), video] }).join()).toMatch(/mischen/);
    expect(App.pruefeZiel({ plattform: "facebook", text: "x", medien: bild(11) }).join()).toMatch(/10 Bilder/);
    expect(App.pruefeZiel({ plattform: "facebook", text: "x", medien: bild(10) })).toEqual([]);
  });
  it("LinkedIn: 3000 Zeichen, kein Video", () => {
    expect(App.pruefeZiel({ plattform: "linkedin", text: "a".repeat(3000), medien: [] })).toEqual([]);
    expect(App.pruefeZiel({ plattform: "linkedin", text: "a".repeat(3005), medien: [] }).join()).toMatch(/5 Zeichen zu lang/);
    expect(App.pruefeZiel({ plattform: "linkedin", text: "x", medien: [video] }).join()).toMatch(/Videos/);
  });
  it("TikTok: genau ein Video, keine Bilder, Titel bis 2200 Zeichen", () => {
    expect(App.pruefeZiel({ plattform: "tiktok", text: "x", medien: [] }).join()).toMatch(/ein Video/);
    expect(App.pruefeZiel({ plattform: "tiktok", text: "x", medien: [video] })).toEqual([]);
    expect(App.pruefeZiel({ plattform: "tiktok", text: "x", medien: [video, ...bild()] }).join()).toMatch(/keine Bilder/);
    expect(App.pruefeZiel({ plattform: "tiktok", text: "a".repeat(2201), medien: [video] }).join()).toMatch(/zu lang/);
  });
  it("Link muss mit http(s) beginnen", () => {
    expect(App.pruefeZiel({ plattform: "facebook", text: "x", medien: [], linkUrl: "gross-ict.ch" }).join()).toMatch(/https/);
    expect(App.pruefeZiel({ plattform: "facebook", text: "x", medien: [], linkUrl: "https://gross-ict.ch" })).toEqual([]);
  });
  it("App und Server entscheiden gleich", () => {
    const fälle = [
      { text: "", medien: [] }, { text: "Hallo", medien: [] }, { text: "x", medien: bild(11) },
      { text: "x", medien: [video] }, { text: "a".repeat(4000), medien: bild(2) }, { text: "x", medien: [video, ...bild()] },
    ];
    for (const p of ["facebook", "linkedin", "tiktok"] as const) {
      for (const f of fälle) {
        expect(Edge.pruefeZiel({ plattform: p, ...f })).toEqual(App.pruefeZiel({ plattform: p, ...f }));
      }
    }
    expect(Edge.PLATTFORMEN).toEqual(App.PLATTFORMEN);
  });
});

describe("gesamtStatus", () => {
  const z = (...s: App.ZielStatus[]) => s.map((status) => ({ status }));
  it("Entwurf bleibt Entwurf", () => expect(App.gesamtStatus("entwurf", z("geplant"))).toBe("entwurf"));
  it("alles geplant", () => expect(App.gesamtStatus("geplant", z("geplant", "geplant"))).toBe("geplant"));
  it("läuft", () => {
    expect(App.gesamtStatus("geplant", z("wird_gesendet", "geplant"))).toBe("in_arbeit");
    expect(App.gesamtStatus("geplant", z("veroeffentlicht", "geplant"))).toBe("in_arbeit");
  });
  it("Endzustände", () => {
    expect(App.gesamtStatus("geplant", z("veroeffentlicht", "veroeffentlicht"))).toBe("veroeffentlicht");
    expect(App.gesamtStatus("geplant", z("fehler", "fehler"))).toBe("fehler");
    expect(App.gesamtStatus("geplant", z("veroeffentlicht", "fehler"))).toBe("teilweise");
  });
  it("ohne Ziele zählt als Entwurf", () => expect(App.gesamtStatus("geplant", [])).toBe("entwurf"));
});

describe("Datum und Zeit", () => {
  it("liest Schweizer Schreibweise", () => {
    const d = App.parseDatumZeit("24.12.2026", "09:30")!;
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 11, 24, 9, 30]);
    expect(App.parseDatumZeit("1.2.2027", "7:05")).not.toBeNull();
  });
  it("lehnt Ungültiges ab", () => {
    expect(App.parseDatumZeit("31.02.2026", "10:00")).toBeNull();
    expect(App.parseDatumZeit("24.13.2026", "10:00")).toBeNull();
    expect(App.parseDatumZeit("24.12.2026", "25:00")).toBeNull();
    expect(App.parseDatumZeit("2026-12-24", "10:00")).toBeNull();
  });
  it("formatiert", () => {
    const d = new Date(2026, 0, 5, 7, 3);
    expect(App.formatDatum(d)).toBe("05.01.2026");
    expect(App.formatZeit(d)).toBe("07:03");
  });
});

describe("kontoZustand", () => {
  const jetzt = new Date("2026-12-20T12:00:00Z");
  it("ohne Ablauf = ok", () => expect(App.kontoZustand({ status: "verbunden", laeuft_ab_am: null }, jetzt).zustand).toBe("ok"));
  it("bald / ok / abgelaufen", () => {
    expect(App.kontoZustand({ status: "verbunden", laeuft_ab_am: "2026-12-25T12:00:00Z" }, jetzt)).toEqual({ zustand: "bald", tage: 5 });
    expect(App.kontoZustand({ status: "verbunden", laeuft_ab_am: "2027-02-20T12:00:00Z" }, jetzt).zustand).toBe("ok");
    expect(App.kontoZustand({ status: "verbunden", laeuft_ab_am: "2026-12-19T12:00:00Z" }, jetzt).zustand).toBe("abgelaufen");
    expect(App.kontoZustand({ status: "abgelaufen", laeuft_ab_am: null }, jetzt).zustand).toBe("abgelaufen");
  });
});

describe("Textaufbereitung (Server)", () => {
  it("LinkedIn maskiert Sonderzeichen des Little Text Formats", () => {
    expect(Edge.linkedinText("Preis (CHF) #web @gross_ict")).toBe("Preis \\(CHF\\) \\#web \\@gross\\_ict");
    expect(Edge.linkedinText("Normal. Text, mit Umlauten äöü!")).toBe("Normal. Text, mit Umlauten äöü!");
  });
  it("eigener Zieltext ersetzt den Haupttext", () => {
    expect(Edge.zielText("Haupt", null)).toBe("Haupt");
    expect(Edge.zielText("Haupt", "  ")).toBe("Haupt");
    expect(Edge.zielText("Haupt", "Eigen")).toBe("Eigen");
  });
  it("Link wandert mit Medien in den Text, sonst bleibt er Vorschaukarte", () => {
    expect(Edge.textMitLink("Hallo", "https://a.ch", false)).toBe("Hallo");
    expect(Edge.textMitLink("Hallo", "https://a.ch", true)).toBe("Hallo\n\nhttps://a.ch");
    expect(Edge.textMitLink("", "https://a.ch", true)).toBe("https://a.ch");
  });
});
