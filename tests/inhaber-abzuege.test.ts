import { describe, expect, it } from "vitest";
import {
  AHV_MINDESTBEITRAG,
  ahvBeitrag,
  ahvSatzProzent,
  berechneInhaberAbzuege,
} from "../lib/inhaber-abzuege";

describe("AHV-Skala Selbständige 2026 (Merkblatt 2.02)", () => {
  it("wählt die Stufe an den Grenzen", () => {
    expect(ahvSatzProzent(10100)).toBe(5.371);
    expect(ahvSatzProzent(17599.99)).toBe(5.371);
    expect(ahvSatzProzent(17600)).toBe(5.494);
    expect(ahvSatzProzent(30499)).toBe(5.864);
    expect(ahvSatzProzent(58000)).toBe(9.321);
    expect(ahvSatzProzent(60499)).toBe(9.321);
    expect(ahvSatzProzent(60500)).toBe(10);
    expect(ahvSatzProzent(250000)).toBe(10);
  });

  it("unter 10'100 gilt der Mindestbeitrag", () => {
    expect(ahvBeitrag(9999)).toBe(AHV_MINDESTBEITRAG);
    expect(ahvBeitrag(0)).toBe(AHV_MINDESTBEITRAG);
    expect(ahvBeitrag(-500)).toBe(AHV_MINDESTBEITRAG);
    expect(ahvBeitrag(10100)).toBeCloseTo(10100 * 0.05371, 6);
  });
});

describe("berechneInhaberAbzuege", () => {
  // Zahlen aus der Buchhaltung 2026: Gewinn auf dem Konto 13'440.81,
  // abzugsfähiger Gewinn nach Ausgaben 13'536.71, Akonto 4'098.60
  const e = {
    gewinnVorSozialabgaben: 13536.71 + 4098.6,
    bezahltAkonto: 4098.6,
    gewinnKonto: 13440.81,
  };
  const r = berechneInhaberAbzuege(e);

  it("rechnet AHV, Verwaltung und FAK vom Gewinn vor Sozialabgaben", () => {
    expect(r.ahvSatzProzent).toBe(5.494);
    expect(r.ahvIvEo).toBeCloseTo(968.88, 2);
    expect(r.verwaltungskosten).toBeCloseTo(19.38, 2);
    expect(r.fak).toBeCloseTo(238.08, 2);
    expect(r.sozialabgaben).toBeCloseTo(1226.34, 2);
  });

  it("rechnet eine Akonto-Rückerstattung nicht in den Reingewinn ein", () => {
    expect(r.sozialabgabenOffen).toBe(0);
    expect(r.rueckerstattung).toBeCloseTo(2872.26, 2);
    expect(r.steuerbaresEinkommen).toBeCloseTo(16408.97, 2);
    expect(r.steuer).toBeCloseTo(2461.35, 2);
    expect(r.totalNochZuBezahlen).toBeCloseTo(r.steuer, 6);
    expect(r.reingewinn).toBeCloseTo(13440.81 - 2461.35, 2);
  });

  it("zieht offene Sozialabgaben ab, wenn das Akonto nicht reicht", () => {
    const k = berechneInhaberAbzuege({ ...e, bezahltAkonto: 500 });
    expect(k.sozialabgabenOffen).toBeCloseTo(k.sozialabgaben - 500, 6);
    expect(k.rueckerstattung).toBe(0);
    expect(k.reingewinn).toBeCloseTo(e.gewinnKonto - k.sozialabgabenOffen - k.steuer, 6);
  });

  it("Total noch zu bezahlen = Gewinn auf dem Konto − Reingewinn", () => {
    for (const akonto of [0, 500, 4098.6, 9000]) {
      const x = berechneInhaberAbzuege({ ...e, bezahltAkonto: akonto });
      expect(e.gewinnKonto - x.totalNochZuBezahlen).toBeCloseTo(x.reingewinn, 6);
    }
  });

  it("bei Verlust: Mindestbeitrag, keine Steuer, keine FAK", () => {
    const v = berechneInhaberAbzuege({ gewinnVorSozialabgaben: -2000, bezahltAkonto: 0, gewinnKonto: -2000 });
    expect(v.fak).toBe(0);
    expect(v.steuer).toBe(0);
    expect(v.ahvIvEo).toBe(AHV_MINDESTBEITRAG);
  });
});
