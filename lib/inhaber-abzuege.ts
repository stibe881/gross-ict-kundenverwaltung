/**
 * Geschätzte Abzüge des Inhabers (Einzelfirma, Kanton Luzern):
 * AHV/IV/EO nach sinkender Beitragsskala, FAK und Einkommenssteuer.
 *
 * Reine Rechenlogik ohne UI, damit sie getestet werden kann.
 *
 * Rumpfjahr (Geschäftsaufnahme unter dem Jahr): Das Einkommen wird für die Beitragsstufe
 * NICHT auf ein Jahr hochgerechnet (WSN Rz 1136, Stand 1.1.2025). Es gilt die Stufe des
 * tatsächlich erzielten Einkommens. Der Zinsabzug auf dem Eigenkapital (Rz 1176) ist nicht
 * berücksichtigt.
 */

/**
 * Sinkende Beitragsskala für Selbständigerwerbende, gültig 2026.
 * Quelle: Merkblatt 2.02 «Beiträge der Selbstständigerwerbenden an die AHV, die IV
 * und die EO» (ahv-iv.ch). Satz in % des Erwerbseinkommens (AHV + IV + EO zusammen).
 * Ab dem Wert in `ab` gilt der Satz bis zur nächsten Stufe.
 */
export const AHV_SKALA_2026: ReadonlyArray<{ ab: number; satz: number }> = [
  { ab: 10100, satz: 5.371 },
  { ab: 17600, satz: 5.494 },
  { ab: 23000, satz: 5.617 },
  { ab: 25500, satz: 5.741 },
  { ab: 28000, satz: 5.864 },
  { ab: 30500, satz: 5.987 },
  { ab: 33000, satz: 6.235 },
  { ab: 35500, satz: 6.481 },
  { ab: 38000, satz: 6.728 },
  { ab: 40500, satz: 6.976 },
  { ab: 43000, satz: 7.222 },
  { ab: 45500, satz: 7.469 },
  { ab: 48000, satz: 7.84 },
  { ab: 50500, satz: 8.209 },
  { ab: 53000, satz: 8.58 },
  { ab: 55500, satz: 8.951 },
  { ab: 58000, satz: 9.321 },
  { ab: 60500, satz: 10 },
];

/** Unter CHF 10'100 Jahreseinkommen gilt der Mindestbeitrag. */
export const AHV_MINDESTBEITRAG = 530;
export const AHV_UNTERE_GRENZE = 10100;

/**
 * Verwaltungskostenbeitrag der Ausgleichskasse Luzern (WAS) für Selbständigerwerbende:
 * 2.00 % der massgebenden Versicherungsbeiträge (was-luzern.ch, «WAS ändert sich ab 2026?»).
 */
export const AHV_VERWALTUNGSKOSTEN = 0.02;

/**
 * FAK Luzern (Familienzulagen), in % des AHV-pflichtigen Einkommens. Gilt für Selbständige
 * gleich wie für Arbeitnehmende; 1.35 % laut was-luzern.ch (Lohnbeiträge / Versicherungsunterstellung).
 */
export const FAK_SATZ = 0.0135;

/** Pauschale für die Einkommenssteuer auf dem steuerbaren Einkommen. */
export const STEUER_SATZ = 0.15;

/** AHV/IV/EO-Beitragssatz in Prozent für ein Jahreseinkommen (ohne Verwaltungskosten). */
export function ahvSatzProzent(einkommen: number): number {
  let satz = AHV_SKALA_2026[0].satz;
  for (const stufe of AHV_SKALA_2026) {
    if (einkommen >= stufe.ab) satz = stufe.satz;
  }
  return satz;
}

/** AHV/IV/EO-Beitrag in CHF (ohne Verwaltungskosten). */
export function ahvBeitrag(einkommen: number): number {
  if (einkommen < AHV_UNTERE_GRENZE) return AHV_MINDESTBEITRAG;
  return (einkommen * ahvSatzProzent(einkommen)) / 100;
}

export type InhaberAbzuegeEingabe = {
  /** Gewinn aus Sicht der Steuer: Einnahmen minus abzugsfähige Ausgaben, die Akonto-Rechnungen der Ausgleichskasse NICHT abgezogen. */
  gewinnVorSozialabgaben: number;
  /** Bereits bezahlte Akonto-Rechnungen der Ausgleichskasse (AHV/IV/EO + FAK). */
  bezahltAkonto: number;
  /** Gewinn aus Sicht des Kontostands (Einnahmen minus alle Ausgaben, Akonto bereits abgezogen). */
  gewinnKonto: number;
};

export type InhaberAbzuege = {
  ahvSatzProzent: number;
  ahvIvEo: number;
  verwaltungskosten: number;
  fak: number;
  /** AHV/IV/EO + Verwaltungskosten + FAK für das ganze Jahr. */
  sozialabgaben: number;
  bezahltAkonto: number;
  /** Noch an die Ausgleichskasse zu zahlen (0, wenn das Akonto reicht). */
  sozialabgabenOffen: number;
  /** Zu viel bezahltes Akonto. Kommt erst mit der Schlussabrechnung zurück, wird nicht eingerechnet. */
  rueckerstattung: number;
  steuerbaresEinkommen: number;
  steuer: number;
  /** Alles, was von {@link gewinnKonto} noch wegzugehen hat: offene Sozialabgaben + Steuer. */
  totalNochZuBezahlen: number;
  /** Was nach Bezahlung aller offenen Beträge von {@link gewinnKonto} übrig bleibt. */
  reingewinn: number;
};

/**
 * Der Reingewinn startet beim Gewinn auf dem Konto und zieht nur ab, was noch
 * zu bezahlen ist. Eine Akonto-Rückerstattung ist noch nicht auf dem Konto und
 * wird deshalb nicht dazugerechnet.
 */
export function berechneInhaberAbzuege(e: InhaberAbzuegeEingabe): InhaberAbzuege {
  const basis = e.gewinnVorSozialabgaben;
  const ahvIvEo = ahvBeitrag(basis);
  const verwaltungskosten = ahvIvEo * AHV_VERWALTUNGSKOSTEN;
  const fak = basis > 0 ? basis * FAK_SATZ : 0;
  const sozialabgaben = ahvIvEo + verwaltungskosten + fak;

  const saldo = sozialabgaben - e.bezahltAkonto;
  const sozialabgabenOffen = Math.max(0, saldo);
  const rueckerstattung = Math.max(0, -saldo);

  // Sozialabgaben des Jahres sind bei der Steuer abzugsfähig – egal, ob schon per Akonto bezahlt.
  const steuerbaresEinkommen = Math.max(0, basis - sozialabgaben);
  const steuer = steuerbaresEinkommen * STEUER_SATZ;

  const totalNochZuBezahlen = sozialabgabenOffen + steuer;
  return {
    ahvSatzProzent: basis < AHV_UNTERE_GRENZE ? 0 : ahvSatzProzent(basis),
    ahvIvEo,
    verwaltungskosten,
    fak,
    sozialabgaben,
    bezahltAkonto: e.bezahltAkonto,
    sozialabgabenOffen,
    rueckerstattung,
    steuerbaresEinkommen,
    steuer,
    totalNochZuBezahlen,
    reingewinn: e.gewinnKonto - totalNochZuBezahlen,
  };
}
