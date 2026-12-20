import { useEffect, useMemo, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, Image, Linking, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ScreenContainer } from "@/components/screen-container";
import { BackButton } from "@/components/back-button";
import { useColors } from "@/hooks/use-colors";
import { useResponsiveLayout } from "@/hooks/use-responsive-layout";
import * as Data from "@/lib/data";
import * as Soc from "@/lib/social";
import type { Plattform } from "@/lib/social";
import { showAlert, showConfirm } from "@/lib/alert";
import { showToast } from "@/components/toast-provider";

type Farben = ReturnType<typeof useColors>;
type Ansicht = "liste" | "editor" | "konten";

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, SFMono-Regular, Menlo, monospace" });
const PLATTFORM_LISTE: Plattform[] = ["facebook", "linkedin", "tiktok"];

const ZIEL_ZEICHEN: Record<Soc.ZielStatus, string> = { geplant: "○", wird_gesendet: "…", veroeffentlicht: "✓", fehler: "✕" };

function statusFarbe(c: Farben, s: Soc.ZielStatus | Soc.GesamtStatus): string {
  if (s === "veroeffentlicht") return c.success;
  if (s === "fehler") return c.error;
  if (s === "wird_gesendet" || s === "in_arbeit" || s === "teilweise") return c.warning;
  return c.muted;
}

function zeitText(b: Soc.Beitrag): { datum: string; zeit: string } {
  if (!b.geplant_am) return { datum: "—", zeit: "Entwurf" };
  const d = new Date(b.geplant_am);
  return { datum: Soc.formatDatum(d), zeit: Soc.formatZeit(d) };
}

export default function SocialMediaScreen() {
  const colors = useColors();
  const { containerStyle, isWide } = useResponsiveLayout();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ verbunden?: string; fehler?: string; anzahl?: string }>();
  const [userId, setUserId] = useState<string | undefined>();
  const [ansicht, setAnsicht] = useState<Ansicht>("liste");
  const [bearbeiten, setBearbeiten] = useState<Soc.Beitrag | null>(null);

  useEffect(() => { Data.supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id)); }, []);

  const konten = useQuery({ queryKey: ["socialKonten"], queryFn: Soc.getKonten });
  const beitraege = useQuery({
    queryKey: ["socialBeitraege"],
    queryFn: Soc.getBeitraege,
    // Solange etwas geplant ist oder gesendet wird, regelmässig nachsehen
    refetchInterval: (q) => ((q.state.data as Soc.Beitrag[] | undefined)?.some((b) => b.status === "geplant" && b.ziele.some((z) => z.status === "geplant" || z.status === "wird_gesendet")) ? 20_000 : false),
  });
  const neuLaden = () => {
    queryClient.invalidateQueries({ queryKey: ["socialKonten"] });
    queryClient.invalidateQueries({ queryKey: ["socialBeitraege"] });
  };

  // Rückkehr von der Anmeldeseite einer Plattform
  useEffect(() => {
    if (params.verbunden) {
      const n = Number(params.anzahl) || 1;
      showToast(`${Soc.PLATTFORMEN[params.verbunden as Plattform]?.label ?? "Konto"} verbunden (${n} ${n === 1 ? "Konto" : "Konten"}).`);
      setAnsicht("konten");
      neuLaden();
      router.replace("/social-media" as any);
    } else if (params.fehler) {
      setAnsicht("konten");
      showAlert("Verbindung fehlgeschlagen", String(params.fehler));
      router.replace("/social-media" as any);
    }
  }, [params.verbunden, params.fehler]);

  const oeffneEditor = (b: Soc.Beitrag | null) => { setBearbeiten(b); setAnsicht("editor"); };

  return (
    <ScreenContainer>
      <ScrollView style={containerStyle} contentContainerStyle={{ padding: isWide ? 32 : 16, paddingBottom: 100 }}>
        <BackButton to="/" />
        <Text style={{ fontSize: 11, letterSpacing: 2, color: colors.primary, fontWeight: "800", marginTop: 6 }}>MARKETING</Text>
        <Text style={{ fontSize: 30, fontWeight: "900", color: colors.text, marginTop: 2 }}>Social Media</Text>
        <Text style={{ fontSize: 14, color: colors.muted, marginTop: 4, maxWidth: 560 }}>
          Einmal schreiben, auf Facebook, LinkedIn und TikTok senden — sofort oder zur Wunschzeit, auf Wunsch mit eigenem Text pro Plattform.
        </Text>

        <View style={{ flexDirection: "row", gap: 22, marginTop: 22, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          {([["liste", "Beiträge"], ["konten", "Konten"]] as [Ansicht, string][]).map(([k, label]) => (
            <TouchableOpacity key={k} onPress={() => setAnsicht(k)} style={{ paddingBottom: 10, marginBottom: -1, borderBottomWidth: 2, borderBottomColor: ansicht === k || (k === "liste" && ansicht === "editor") ? colors.primary : "transparent" }}>
              <Text style={{ fontSize: 14, fontWeight: "800", color: ansicht === k || (k === "liste" && ansicht === "editor") ? colors.text : colors.muted }}>{label}</Text>
            </TouchableOpacity>
          ))}
          <View style={{ flex: 1 }} />
          {ansicht !== "editor" && (
            <TouchableOpacity onPress={() => oeffneEditor(null)} style={{ paddingBottom: 10 }}>
              <Text style={{ fontSize: 14, fontWeight: "900", color: colors.primary }}>+ Neuer Beitrag</Text>
            </TouchableOpacity>
          )}
        </View>

        {ansicht === "konten" && (
          <KontenAnsicht colors={colors} konten={konten.data || []} laedt={konten.isLoading} fehler={konten.error as Error | null} neuLaden={neuLaden} />
        )}
        {ansicht === "liste" && (
          <Liste colors={colors} beitraege={beitraege.data || []} konten={konten.data || []} laedt={beitraege.isLoading}
            fehler={beitraege.error as Error | null} onOeffnen={oeffneEditor} />
        )}
        {ansicht === "editor" && (
          <Editor key={bearbeiten?.id || "neu"} colors={colors} konten={konten.data || []} beitrag={bearbeiten} userId={userId}
            onFertig={() => { setAnsicht("liste"); setBearbeiten(null); neuLaden(); }}
            onZurueck={() => { setAnsicht("liste"); setBearbeiten(null); }}
            onDuplizieren={(b) => { neuLaden(); setBearbeiten(b); }}
            onAktualisieren={neuLaden}
            onKonten={() => setAnsicht("konten")} />
        )}
      </ScrollView>
    </ScreenContainer>
  );
}

// ── Bausteine ─────────────────────────────────────────────────────────────

function Etikett({ colors, text }: { colors: Farben; text: string }) {
  return <Text style={{ fontSize: 11, letterSpacing: 1.6, fontWeight: "800", color: colors.muted, marginBottom: 8 }}>{text.toUpperCase()}</Text>;
}

function Knopf({ colors, text, onPress, variante = "primaer", aus = false, klein = false }: {
  colors: Farben; text: string; onPress: () => void; variante?: "primaer" | "rand" | "gefahr"; aus?: boolean; klein?: boolean;
}) {
  const farbe = variante === "primaer" ? "#1C1D27" : variante === "gefahr" ? colors.error : colors.text;
  return (
    <TouchableOpacity onPress={aus ? undefined : onPress} disabled={aus} activeOpacity={0.8}
      style={{
        backgroundColor: variante === "primaer" ? colors.primary : "transparent", borderWidth: 1,
        borderColor: variante === "primaer" ? colors.primary : variante === "gefahr" ? colors.error : colors.border,
        paddingHorizontal: klein ? 12 : 18, paddingVertical: klein ? 6 : 11, opacity: aus ? 0.35 : 1,
      }}>
      <Text style={{ fontSize: klein ? 12 : 13.5, fontWeight: "900", color: farbe }}>{text}</Text>
    </TouchableOpacity>
  );
}

function Kuerzel({ colors, plattform, status }: { colors: Farben; plattform: Plattform; status?: Soc.ZielStatus }) {
  const f = status ? statusFarbe(colors, status) : colors.muted;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: status ? f : colors.border, paddingHorizontal: 6, paddingVertical: 2, marginRight: 6 }}>
      <Text style={{ fontSize: 11, fontWeight: "900", color: status ? f : colors.text, fontFamily: MONO }}>{Soc.PLATTFORMEN[plattform].kurz}</Text>
      {status && <Text style={{ fontSize: 11, fontWeight: "900", color: f, marginLeft: 4 }}>{ZIEL_ZEICHEN[status]}</Text>}
    </View>
  );
}

function Eingabe({ colors, value, onChange, placeholder, mehrzeilig, breite, editierbar = true }: {
  colors: Farben; value: string; onChange: (v: string) => void; placeholder?: string; mehrzeilig?: boolean; breite?: number; editierbar?: boolean;
}) {
  return (
    <TextInput
      value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors.muted}
      multiline={mehrzeilig} editable={editierbar} autoCapitalize="none"
      style={{
        borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, color: colors.text, fontSize: 15,
        paddingHorizontal: 12, paddingVertical: 10, minHeight: mehrzeilig ? 130 : undefined, width: breite, textAlignVertical: mehrzeilig ? "top" : "center",
        ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as any) : {}),
      }}
    />
  );
}

// ── Beiträge ──────────────────────────────────────────────────────────────

const FILTER: { key: string; label: string; passt: (s: Soc.GesamtStatus) => boolean }[] = [
  { key: "alle", label: "Alle", passt: () => true },
  { key: "geplant", label: "Geplant", passt: (s) => s === "geplant" || s === "in_arbeit" },
  { key: "veroeffentlicht", label: "Veröffentlicht", passt: (s) => s === "veroeffentlicht" || s === "teilweise" },
  { key: "entwurf", label: "Entwürfe", passt: (s) => s === "entwurf" },
  { key: "fehler", label: "Fehler", passt: (s) => s === "fehler" || s === "teilweise" },
];

function Liste({ colors, beitraege, konten, laedt, fehler, onOeffnen }: {
  colors: Farben; beitraege: Soc.Beitrag[]; konten: Soc.Konto[]; laedt: boolean; fehler: Error | null; onOeffnen: (b: Soc.Beitrag) => void;
}) {
  const [filter, setFilter] = useState("alle");
  const kontoNr = useMemo(() => new Map(konten.map((k) => [k.id, k])), [konten]);

  const zeilen = useMemo(() => {
    const f = FILTER.find((x) => x.key === filter)!;
    const mitStatus = beitraege.map((b) => ({ b, s: Soc.gesamtStatus(b.status, b.ziele) })).filter((x) => f.passt(x.s));
    const anstehend = mitStatus.filter((x) => ["geplant", "in_arbeit", "entwurf"].includes(x.s))
      .sort((a, c) => (a.b.geplant_am ? new Date(a.b.geplant_am).getTime() : Infinity) - (c.b.geplant_am ? new Date(c.b.geplant_am).getTime() : Infinity));
    const erledigt = mitStatus.filter((x) => !["geplant", "in_arbeit", "entwurf"].includes(x.s))
      .sort((a, c) => new Date(c.b.geplant_am || c.b.created_at).getTime() - new Date(a.b.geplant_am || a.b.created_at).getTime());
    return { anstehend, erledigt };
  }, [beitraege, filter]);

  if (laedt) return <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />;
  if (fehler) return <Text style={{ color: colors.error, marginTop: 24 }}>{fehler.message}</Text>;

  const Zeile = ({ b, s }: { b: Soc.Beitrag; s: Soc.GesamtStatus }) => {
    const t = zeitText(b);
    return (
      <TouchableOpacity onPress={() => onOeffnen(b)} activeOpacity={0.7}
        style={{ flexDirection: "row", paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: colors.border }}>
        <View style={{ width: 96 }}>
          <Text style={{ fontFamily: MONO, fontSize: 13, color: colors.text, fontWeight: "700" }}>{t.datum}</Text>
          <Text style={{ fontFamily: MONO, fontSize: 13, color: colors.muted, marginTop: 2 }}>{t.zeit}</Text>
        </View>
        <View style={{ flex: 1, paddingRight: 10 }}>
          <Text numberOfLines={2} style={{ fontSize: 15, fontWeight: "600", color: colors.text, lineHeight: 21 }}>
            {Soc.vorschauText(b.text, 140) || (b.medien.length ? `${b.medien.length} Datei(en)` : "(leer)")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 8, rowGap: 6 }}>
            {b.ziele.length === 0 && <Text style={{ fontSize: 12, color: colors.muted }}>Kein Konto gewählt</Text>}
            {b.ziele.map((z) => {
              const k = kontoNr.get(z.account_id);
              return k ? <Kuerzel key={z.id} colors={colors} plattform={k.plattform} status={z.status} /> : null;
            })}
          </View>
        </View>
        <Text style={{ width: 92, textAlign: "right", fontSize: 12, fontWeight: "800", color: statusFarbe(colors, s) }}>
          {Soc.GESAMT_STATUS_TEXT[s]}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <View style={{ marginTop: 18 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14, marginBottom: 6 }}>
        {FILTER.map((f) => (
          <TouchableOpacity key={f.key} onPress={() => setFilter(f.key)}>
            <Text style={{ fontSize: 13, fontWeight: "800", color: filter === f.key ? colors.primary : colors.muted }}>{f.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {zeilen.anstehend.length === 0 && zeilen.erledigt.length === 0 && (
        <Text style={{ color: colors.muted, marginTop: 36, fontSize: 15, lineHeight: 22, maxWidth: 480 }}>
          Noch nichts da. Verbinden Sie unter «Konten» Ihre Profile und schreiben Sie den ersten Beitrag.
        </Text>
      )}
      {zeilen.anstehend.length > 0 && (
        <>
          <Text style={{ fontSize: 11, letterSpacing: 1.6, fontWeight: "800", color: colors.muted, marginTop: 22, marginBottom: 2 }}>ANSTEHEND</Text>
          <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
            {zeilen.anstehend.map((x) => <Zeile key={x.b.id} {...x} />)}
          </View>
        </>
      )}
      {zeilen.erledigt.length > 0 && (
        <>
          <Text style={{ fontSize: 11, letterSpacing: 1.6, fontWeight: "800", color: colors.muted, marginTop: 28, marginBottom: 2 }}>ERLEDIGT</Text>
          <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
            {zeilen.erledigt.map((x) => <Zeile key={x.b.id} {...x} />)}
          </View>
        </>
      )}
    </View>
  );
}

// ── Editor ────────────────────────────────────────────────────────────────

interface Wahl { an: boolean; eigen: boolean; text: string; sichtbarkeit: string }

function morgenNeun(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
}

function Editor({ colors, konten, beitrag, userId, onFertig, onZurueck, onDuplizieren, onAktualisieren, onKonten }: {
  colors: Farben; konten: Soc.Konto[]; beitrag: Soc.Beitrag | null; userId?: string;
  onFertig: () => void; onZurueck: () => void; onDuplizieren: (b: Soc.Beitrag) => void; onAktualisieren: () => void; onKonten: () => void;
}) {
  const bestehend = !!beitrag?.id;
  const [text, setText] = useState(beitrag?.text || "");
  const [link, setLink] = useState(beitrag?.link_url || "");
  const [medien, setMedien] = useState<Soc.Medium[]>(beitrag?.medien || []);
  const [laedtHoch, setLaedtHoch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modus, setModus] = useState<"sofort" | "planen">(beitrag?.status === "geplant" && beitrag.geplant_am ? "planen" : "sofort");
  const start = beitrag?.geplant_am ? new Date(beitrag.geplant_am) : morgenNeun();
  const [datum, setDatum] = useState(Soc.formatDatum(start));
  const [zeit, setZeit] = useState(Soc.formatZeit(start));
  const [wahl, setWahl] = useState<Record<string, Wahl>>(() => {
    const w: Record<string, Wahl> = {};
    for (const z of beitrag?.ziele || []) {
      w[z.account_id] = { an: true, eigen: z.text != null && z.text !== "", text: z.text || "", sichtbarkeit: String(z.optionen?.sichtbarkeit || "SELF_ONLY") };
    }
    return w;
  });

  const zielVon = (kontoId: string) => beitrag?.ziele.find((z) => z.account_id === kontoId);
  const gesperrt = (kontoId: string) => zielVon(kontoId)?.status === "veroeffentlicht";
  const gesamt = beitrag?.id ? Soc.gesamtStatus(beitrag.status, beitrag.ziele) : "entwurf";
  const nurAnsicht = gesamt === "veroeffentlicht" || gesamt === "in_arbeit";

  const gewaehlteKonten = konten.filter((k) => wahl[k.id]?.an && !gesperrt(k.id));
  const probleme = gewaehlteKonten.flatMap((k) => {
    const w = wahl[k.id];
    const t = w.eigen ? w.text : text;
    return Soc.pruefeZiel({ plattform: k.plattform, text: t, medien, linkUrl: link.trim() || null }).map((p) => ({ konto: k, text: p }));
  });

  const stelle = (id: string, teil: Partial<Wahl>) => {
    const basis: Wahl = { an: false, eigen: false, text: "", sichtbarkeit: "SELF_ONLY" };
    setWahl((w) => ({ ...w, [id]: { ...basis, ...w[id], ...teil } }));
  };

  const dateiWaehlen = async () => {
    if (!userId) return;
    try {
      const r = await DocumentPicker.getDocumentAsync({ type: ["image/*", "video/*"], multiple: true, copyToCacheDirectory: true });
      if (r.canceled) return;
      setLaedtHoch(true);
      const neu: Soc.Medium[] = [];
      for (const a of r.assets) {
        neu.push(await Soc.mediumHochladen({ uri: a.uri, name: a.name, mimeType: a.mimeType, size: a.size, file: (a as any).file }, userId));
      }
      setMedien((m) => [...m, ...neu]);
    } catch (e) {
      showAlert("Datei nicht hinzugefügt", (e as Error).message);
    } finally {
      setLaedtHoch(false);
    }
  };

  const speichern = async (art: "entwurf" | "senden") => {
    let geplantAm: Date | null = null;
    if (art === "senden") {
      if (gewaehlteKonten.length === 0) { showAlert("Kein Konto gewählt", "Bitte mindestens ein Konto auswählen."); return; }
      if (probleme.length > 0) { showAlert("Beitrag noch nicht sendbar", probleme.map((p) => p.text).join("\n")); return; }
      if (modus === "planen") {
        geplantAm = Soc.parseDatumZeit(datum, zeit);
        if (!geplantAm) { showAlert("Zeitpunkt ungültig", "Bitte Datum als TT.MM.JJJJ und Zeit als HH:MM eingeben."); return; }
        if (geplantAm.getTime() < Date.now() + 30_000) { showAlert("Zeitpunkt liegt in der Vergangenheit", "Bitte einen späteren Zeitpunkt wählen oder «Sofort» verwenden."); return; }
      } else {
        geplantAm = new Date();
      }
    } else if (modus === "planen") {
      geplantAm = Soc.parseDatumZeit(datum, zeit);
    }

    const ausfuehren = async () => {
      setBusy(true);
      try {
        const ziele = gewaehlteKonten.map((k) => {
          const w = wahl[k.id];
          return {
            accountId: k.id,
            text: w.eigen && w.text.trim() ? w.text : null,
            optionen: k.plattform === "tiktok" ? { sichtbarkeit: w.sichtbarkeit } : {},
          };
        });
        const postId = await Soc.speichereBeitrag(bestehend ? beitrag!.id : null, {
          text, linkUrl: link.trim() || null, medien, ziele,
          status: art === "senden" ? "geplant" : "entwurf", geplantAm,
        }, userId);
        if (art === "entwurf") { showToast("Entwurf gespeichert."); onFertig(); return; }
        if (modus === "planen") {
          showToast(`Geplant für ${Soc.formatDatum(geplantAm!)}, ${Soc.formatZeit(geplantAm!)} Uhr.`);
          onFertig();
          return;
        }
        const r = await Soc.sofortSenden(postId);
        if (r.fehler > 0) {
          showAlert("Nicht alles gesendet", `${r.veroeffentlicht} von ${r.beansprucht} veröffentlicht. Die Fehlermeldungen stehen beim Beitrag.`);
        } else {
          showToast(r.veroeffentlicht === 1 ? "Veröffentlicht." : `Auf ${r.veroeffentlicht} Konten veröffentlicht.`);
        }
        onFertig();
      } catch (e) {
        showAlert("Speichern fehlgeschlagen", (e as Error).message);
      } finally {
        setBusy(false);
      }
    };

    if (art === "senden" && modus === "sofort") {
      showConfirm("Jetzt veröffentlichen?", `Der Beitrag geht sofort an: ${gewaehlteKonten.map((k) => k.name).join(", ")}.`, ausfuehren, "Veröffentlichen");
    } else {
      await ausfuehren();
    }
  };

  const loeschen = () => {
    if (!beitrag?.id) return;
    showConfirm("Beitrag löschen?", "Entfernt nur den Eintrag im CRM. Bereits veröffentlichte Beiträge bleiben auf der Plattform stehen.", async () => {
      try { await Soc.loescheBeitrag(beitrag.id); showToast("Beitrag gelöscht."); onFertig(); } catch (e) { showAlert("Fehler", (e as Error).message); }
    }, "Löschen");
  };

  const erneut = async (z: Soc.Ziel) => {
    try {
      setBusy(true);
      await Soc.zielErneutVersuchen(beitrag!.id, z.id);
      showToast("Erneut gesendet.");
      onFertig();
    } catch (e) { showAlert("Fehler", (e as Error).message); setBusy(false); }
  };

  const duplizieren = () => {
    if (!beitrag) return;
    onDuplizieren({
      ...beitrag, id: "", status: "entwurf", geplant_am: null,
      ziele: beitrag.ziele.map((z) => ({ ...z, id: "", status: "geplant", fehler: null, extern_url: null, extern_id: null, veroeffentlicht_am: null })),
    });
  };

  const bearbeitbar = !nurAnsicht;

  return (
    <View style={{ marginTop: 22 }}>
      <TouchableOpacity onPress={onZurueck}><Text style={{ fontSize: 13, fontWeight: "800", color: colors.muted }}>← Alle Beiträge</Text></TouchableOpacity>
      <Text style={{ fontSize: 22, fontWeight: "900", color: colors.text, marginTop: 8, marginBottom: 18 }}>
        {bestehend ? "Beitrag" : "Neuer Beitrag"}
      </Text>

      {/* Status der Ziele bei bestehenden Beiträgen */}
      {bestehend && beitrag!.ziele.length > 0 && (
        <View style={{ marginBottom: 22, borderTopWidth: 1, borderTopColor: colors.border }}>
          {beitrag!.ziele.map((z) => {
            const k = konten.find((x) => x.id === z.account_id);
            return (
              <View key={z.id} style={{ paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  {k && <Kuerzel colors={colors} plattform={k.plattform} status={z.status} />}
                  <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: colors.text }}>{k?.name || "Konto entfernt"}</Text>
                  <Text style={{ fontSize: 12, fontWeight: "800", color: statusFarbe(colors, z.status) }}>
                    {{ geplant: "Geplant", wird_gesendet: "Wird gesendet", veroeffentlicht: "Veröffentlicht", fehler: "Fehler" }[z.status]}
                  </Text>
                </View>
                {z.status === "fehler" && !!z.fehler && <Text style={{ color: colors.error, fontSize: 13, marginTop: 6, lineHeight: 18 }}>{z.fehler}</Text>}
                <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
                  {!!z.extern_url && <Knopf colors={colors} klein variante="rand" text="Ansehen" onPress={() => Linking.openURL(z.extern_url!)} />}
                  {z.status === "fehler" && <Knopf colors={colors} klein text="Erneut versuchen" aus={busy} onPress={() => erneut(z)} />}
                </View>
              </View>
            );
          })}
        </View>
      )}

      <Etikett colors={colors} text="Text" />
      <Eingabe colors={colors} value={text} onChange={setText} mehrzeilig placeholder="Was gibt es Neues?" editierbar={bearbeitbar} />
      <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6, fontFamily: MONO }}>{text.length} Zeichen</Text>

      <View style={{ height: 22 }} />
      <Etikett colors={colors} text="Link (optional)" />
      <Eingabe colors={colors} value={link} onChange={setLink} placeholder="https://gross-ict.ch/…" editierbar={bearbeitbar} />

      <View style={{ height: 22 }} />
      <Etikett colors={colors} text="Bilder und Videos" />
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        {medien.map((m, i) => (
          <View key={m.url} style={{ flexDirection: "row", alignItems: "center", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            {m.typ === "bild"
              ? <Image source={{ uri: m.url }} style={{ width: 44, height: 44, backgroundColor: colors.surface }} />
              : <View style={{ width: 44, height: 44, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 10, fontWeight: "900", color: colors.muted }}>VIDEO</Text></View>}
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text numberOfLines={1} style={{ fontSize: 14, color: colors.text, fontWeight: "600" }}>{m.name || (m.typ === "bild" ? "Bild" : "Video")}</Text>
              {!!m.groesse && <Text style={{ fontSize: 12, color: colors.muted, fontFamily: MONO }}>{(m.groesse / 1024 / 1024).toFixed(1)} MB</Text>}
            </View>
            {bearbeitbar && (
              <TouchableOpacity onPress={() => { Soc.mediumEntfernen(m).catch(() => {}); setMedien((x) => x.filter((_, j) => j !== i)); }}>
                <Text style={{ color: colors.error, fontSize: 13, fontWeight: "800" }}>Entfernen</Text>
              </TouchableOpacity>
            )}
          </View>
        ))}
      </View>
      {bearbeitbar && (
        <View style={{ marginTop: 10, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Knopf colors={colors} variante="rand" klein text={laedtHoch ? "Lädt hoch …" : "+ Datei hinzufügen"} aus={laedtHoch} onPress={dateiWaehlen} />
          <Text style={{ fontSize: 12, color: colors.muted }}>JPG, PNG, WebP · MP4, MOV (bis 64 MB)</Text>
        </View>
      )}

      <View style={{ height: 26 }} />
      <Etikett colors={colors} text="Senden an" />
      {konten.length === 0 ? (
        <View>
          <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>Noch kein Konto verbunden.</Text>
          <View style={{ marginTop: 10, alignSelf: "flex-start" }}><Knopf colors={colors} text="Konten verbinden" onPress={onKonten} /></View>
        </View>
      ) : (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
          {konten.map((k) => {
            const w = wahl[k.id];
            const sperre = gesperrt(k.id);
            const an = !!w?.an;
            const zustand = Soc.kontoZustand(k);
            const meine = probleme.filter((p) => p.konto.id === k.id);
            return (
              <View key={k.id} style={{ paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                <TouchableOpacity disabled={sperre || !bearbeitbar || zustand.zustand === "abgelaufen"} onPress={() => stelle(k.id, { an: !an })}
                  style={{ flexDirection: "row", alignItems: "center", opacity: zustand.zustand === "abgelaufen" ? 0.5 : 1 }}>
                  <View style={{ width: 20, height: 20, borderWidth: 1.5, borderColor: an || sperre ? colors.primary : colors.border, backgroundColor: an || sperre ? colors.primary : "transparent", alignItems: "center", justifyContent: "center", marginRight: 12 }}>
                    {(an || sperre) && <Text style={{ fontSize: 12, fontWeight: "900", color: "#1C1D27" }}>✓</Text>}
                  </View>
                  <Kuerzel colors={colors} plattform={k.plattform} />
                  <Text style={{ flex: 1, fontSize: 15, fontWeight: "700", color: colors.text }}>{k.name}</Text>
                  {sperre && <Text style={{ fontSize: 12, color: colors.success, fontWeight: "800" }}>Veröffentlicht</Text>}
                  {zustand.zustand === "abgelaufen" && <Text style={{ fontSize: 12, color: colors.error, fontWeight: "800" }}>Neu verbinden</Text>}
                </TouchableOpacity>

                {an && !sperre && bearbeitbar && (
                  <View style={{ marginLeft: 32, marginTop: 10 }}>
                    <TouchableOpacity onPress={() => stelle(k.id, { eigen: !w.eigen, text: w.text || text })}>
                      <Text style={{ fontSize: 13, fontWeight: "800", color: colors.primary }}>
                        {w.eigen ? "– Eigenen Text entfernen" : `+ Eigener Text für ${Soc.PLATTFORMEN[k.plattform].label}`}
                      </Text>
                    </TouchableOpacity>
                    {w.eigen && (
                      <View style={{ marginTop: 8 }}>
                        <Eingabe colors={colors} value={w.text} onChange={(v) => stelle(k.id, { text: v })} mehrzeilig />
                        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4, fontFamily: MONO }}>
                          {w.text.length} / {Soc.PLATTFORMEN[k.plattform].maxZeichen}
                        </Text>
                      </View>
                    )}
                    {k.plattform === "tiktok" && (
                      <View style={{ marginTop: 10 }}>
                        <Text style={{ fontSize: 12, color: colors.muted, marginBottom: 6 }}>Sichtbarkeit</Text>
                        <View style={{ flexDirection: "row", gap: 16 }}>
                          {([["SELF_ONLY", "Nur ich"], ["PUBLIC_TO_EVERYONE", "Öffentlich"]] as const).map(([v, l]) => (
                            <TouchableOpacity key={v} onPress={() => stelle(k.id, { sichtbarkeit: v })}>
                              <Text style={{ fontSize: 13, fontWeight: "800", color: w.sichtbarkeit === v ? colors.primary : colors.muted }}>{l}</Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6, lineHeight: 17 }}>
                          «Öffentlich» geht erst, wenn TikTok die App freigegeben hat. Bis dahin sind nur private Beiträge möglich.
                        </Text>
                      </View>
                    )}
                    {meine.map((p, i) => <Text key={i} style={{ color: colors.error, fontSize: 13, marginTop: 6 }}>{p.text}</Text>)}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      {bearbeitbar && (
        <>
          <View style={{ height: 26 }} />
          <Etikett colors={colors} text="Wann" />
          <View style={{ flexDirection: "row", gap: 20, marginBottom: 12 }}>
            {([["sofort", "Sofort"], ["planen", "Planen"]] as const).map(([v, l]) => (
              <TouchableOpacity key={v} onPress={() => setModus(v)} style={{ paddingBottom: 4, borderBottomWidth: 2, borderBottomColor: modus === v ? colors.primary : "transparent" }}>
                <Text style={{ fontSize: 15, fontWeight: "900", color: modus === v ? colors.text : colors.muted }}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {modus === "planen" && (
            <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
              <Eingabe colors={colors} value={datum} onChange={setDatum} placeholder="TT.MM.JJJJ" breite={140} />
              <Eingabe colors={colors} value={zeit} onChange={setZeit} placeholder="HH:MM" breite={90} />
              <Text style={{ fontSize: 12, color: colors.muted }}>Uhr</Text>
            </View>
          )}

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 28 }}>
            <Knopf colors={colors} text={busy ? "Einen Moment …" : modus === "sofort" ? "Jetzt posten" : "Planen"} aus={busy || laedtHoch}
              onPress={() => speichern("senden")} />
            <Knopf colors={colors} variante="rand" text="Als Entwurf speichern" aus={busy || laedtHoch} onPress={() => speichern("entwurf")} />
            {bestehend && <Knopf colors={colors} variante="gefahr" text="Löschen" aus={busy} onPress={loeschen} />}
          </View>
        </>
      )}
      {!bearbeitbar && (
        <View style={{ flexDirection: "row", gap: 12, marginTop: 24 }}>
          <Knopf colors={colors} text="Als neuen Beitrag duplizieren" onPress={duplizieren} />
          <Knopf colors={colors} variante="gefahr" text="Löschen" onPress={loeschen} />
        </View>
      )}
      {gesamt === "in_arbeit" && <Text style={{ color: colors.warning, marginTop: 12, fontSize: 13 }}>Wird gerade gesendet. <Text onPress={onAktualisieren} style={{ textDecorationLine: "underline" }}>Aktualisieren</Text></Text>}
    </View>
  );
}

// ── Konten ────────────────────────────────────────────────────────────────

function KontenAnsicht({ colors, konten, laedt, fehler, neuLaden }: {
  colors: Farben; konten: Soc.Konto[]; laedt: boolean; fehler: Error | null; neuLaden: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const verbinden = async (p: Plattform) => {
    setBusy(p);
    try { await Soc.verbindungStarten(p); } catch (e) { showAlert("Verbinden nicht möglich", (e as Error).message); setBusy(null); }
  };
  const trennen = (k: Soc.Konto) => {
    showConfirm(`${k.name} trennen?`, "Die Zugangsdaten werden gelöscht. Noch nicht gesendete Beiträge für dieses Konto entfallen.", async () => {
      try { await Soc.kontoTrennen(k.id); showToast("Konto getrennt."); neuLaden(); } catch (e) { showAlert("Fehler", (e as Error).message); }
    }, "Trennen");
  };

  return (
    <View style={{ marginTop: 22 }}>
      <Etikett colors={colors} text="Verbundene Konten" />
      {laedt && <ActivityIndicator color={colors.primary} style={{ marginVertical: 20 }} />}
      {fehler && <Text style={{ color: colors.error }}>{fehler.message}</Text>}
      {!laedt && konten.length === 0 && <Text style={{ color: colors.muted, fontSize: 14, marginBottom: 6 }}>Noch kein Konto verbunden.</Text>}
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        {konten.map((k) => {
          const z = Soc.kontoZustand(k);
          const farbe = z.zustand === "ok" ? colors.success : z.zustand === "bald" ? colors.warning : colors.error;
          const info = z.zustand === "abgelaufen"
            ? `Abgelaufen${k.status_hinweis ? ` — ${k.status_hinweis}` : ""}`
            : z.tage != null ? `Verbunden · noch ${z.tage} ${z.tage === 1 ? "Tag" : "Tage"}` : "Verbunden";
          return (
            <View key={k.id} style={{ paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border }}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Kuerzel colors={colors} plattform={k.plattform} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: "800", color: colors.text }}>{k.name}</Text>
                  <Text style={{ fontSize: 12, color: farbe, marginTop: 2, fontWeight: "700" }}>{info}</Text>
                </View>
                {z.zustand !== "ok" && <View style={{ marginRight: 8 }}><Knopf colors={colors} klein text="Neu verbinden" onPress={() => verbinden(k.plattform)} /></View>}
                <Knopf colors={colors} klein variante="gefahr" text="Trennen" onPress={() => trennen(k)} />
              </View>
            </View>
          );
        })}
      </View>

      <View style={{ height: 30 }} />
      <Etikett colors={colors} text="Konto hinzufügen" />
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        {PLATTFORM_LISTE.map((p) => (
          <View key={p} style={{ flexDirection: "row", alignItems: "center", paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Kuerzel colors={colors} plattform={p} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: "800", color: colors.text }}>{Soc.PLATTFORMEN[p].label}</Text>
              <Text style={{ fontSize: 12, color: colors.muted, marginTop: 2 }}>
                {p === "facebook" ? "Facebook-Seiten (nicht private Profile)" : p === "linkedin" ? "Persönliches Profil" : "Konto des Creators · nur Videos"}
              </Text>
            </View>
            <Knopf colors={colors} klein variante="rand" text={busy === p ? "Öffnet …" : "Verbinden"} aus={busy !== null} onPress={() => verbinden(p)} />
          </View>
        ))}
      </View>
      <Text style={{ fontSize: 12.5, color: colors.muted, marginTop: 14, lineHeight: 19, maxWidth: 560 }}>
        Sie melden sich dabei direkt bei der Plattform an; das CRM speichert nur den Zugangsschlüssel, nie das Passwort. LinkedIn-Anmeldungen gelten rund 60 Tage und müssen danach erneuert werden.
      </Text>
    </View>
  );
}
