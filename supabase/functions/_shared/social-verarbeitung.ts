// Sendet fällige Beitragsziele an die Plattformen. Wird vom Zeitplaner (jede Minute)
// und von «Jetzt posten» benutzt. Die Zuteilung geschieht atomar in der Datenbank
// (social_beanspruchen), damit nichts doppelt veröffentlicht wird.
import { pruefeZiel, zielText, type Medium, type Plattform } from "./social-regeln.ts";
import { PlattformFehler, veroeffentliche, type KontoMitTokens, type Tokens } from "./social-plattformen.ts";

export interface Verarbeitung { beansprucht: number; veroeffentlicht: number; fehler: number }

const kuerzen = (s: string) => (s.length > 600 ? s.slice(0, 597) + "…" : s);

async function einZiel(admin: any, ziel: any): Promise<boolean> {
  const fertig = (werte: Record<string, unknown>) =>
    admin.from("social_post_targets").update(werte).eq("id", ziel.id);
  const scheitern = async (text: string) => { await fertig({ status: "fehler", fehler: kuerzen(text) }); return false; };

  try {
    const [{ data: post }, { data: konto }, { data: tok }] = await Promise.all([
      admin.from("social_posts").select("*").eq("id", ziel.post_id).maybeSingle(),
      admin.from("social_accounts").select("*").eq("id", ziel.account_id).maybeSingle(),
      admin.from("social_account_tokens").select("*").eq("account_id", ziel.account_id).maybeSingle(),
    ]);
    if (!post) return await scheitern("Beitrag nicht mehr vorhanden.");
    if (!konto || !tok) return await scheitern("Konto ist nicht mehr verbunden.");
    if (konto.status !== "verbunden") {
      return await scheitern(`Konto «${konto.name}» muss neu verbunden werden${konto.status_hinweis ? ` (${konto.status_hinweis})` : ""}.`);
    }

    const medien: Medium[] = Array.isArray(post.medien) ? post.medien : [];
    const text = zielText(post.text || "", ziel.text);
    const probleme = pruefeZiel({ plattform: konto.plattform as Plattform, text, medien, linkUrl: post.link_url });
    if (probleme.length > 0) return await scheitern(probleme.join(" "));

    const k: KontoMitTokens = {
      id: konto.id, plattform: konto.plattform, extern_id: konto.extern_id, typ: konto.typ, name: konto.name,
      tokens: {
        access_token: tok.access_token, refresh_token: tok.refresh_token,
        access_laeuft_ab_am: tok.access_laeuft_ab_am, refresh_laeuft_ab_am: tok.refresh_laeuft_ab_am, scopes: tok.scopes,
      },
    };
    const speichern = async (t: Tokens) => {
      await admin.from("social_account_tokens").update({
        access_token: t.access_token, refresh_token: t.refresh_token ?? null,
        access_laeuft_ab_am: t.access_laeuft_ab_am ?? null, refresh_laeuft_ab_am: t.refresh_laeuft_ab_am ?? null,
        scopes: t.scopes ?? null, updated_at: new Date().toISOString(),
      }).eq("account_id", konto.id);
    };

    try {
      const r = await veroeffentliche(k, { text, medien, linkUrl: post.link_url, optionen: ziel.optionen || {} }, speichern);
      await fertig({
        status: "veroeffentlicht", extern_id: r.externId, extern_url: r.url ?? null,
        fehler: null, veroeffentlicht_am: new Date().toISOString(),
      });
      return true;
    } catch (e) {
      if (e instanceof PlattformFehler && e.abgelaufen) {
        await admin.from("social_accounts").update({ status: "abgelaufen", status_hinweis: kuerzen(e.message) }).eq("id", konto.id);
      }
      return await scheitern((e as Error).message || "Unbekannter Fehler.");
    }
  } catch (e) {
    return await scheitern(`Interner Fehler: ${(e as Error).message}`);
  }
}

export async function verarbeite(admin: any, opt: { postId?: string; limit?: number } = {}): Promise<Verarbeitung> {
  const { data, error } = await admin.rpc("social_beanspruchen", { p_post_id: opt.postId ?? null, p_limit: opt.limit ?? 6 });
  if (error) throw new Error(error.message);
  const ziele: any[] = data || [];
  const ergebnis: Verarbeitung = { beansprucht: ziele.length, veroeffentlicht: 0, fehler: 0 };
  // Höchstens drei gleichzeitig (Videos liegen während des Uploads im Arbeitsspeicher)
  for (let i = 0; i < ziele.length; i += 3) {
    const paket = await Promise.all(ziele.slice(i, i + 3).map((z) => einZiel(admin, z)));
    for (const ok of paket) ok ? ergebnis.veroeffentlicht++ : ergebnis.fehler++;
  }
  return ergebnis;
}
