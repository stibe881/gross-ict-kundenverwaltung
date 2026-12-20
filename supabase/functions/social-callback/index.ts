// Rückkehradresse der Plattformen nach der Anmeldung (OAuth). Öffentlich erreichbar
// (verify_jwt = false), gesichert durch den einmaligen, zufälligen «state».
// Ablauf: state prüfen -> Code gegen Token tauschen -> Konten speichern -> zurück in die App.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { verbinde } from "../_shared/social-plattformen.ts";

function zurueck(url: string, params: Record<string, string>): Response {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: u.toString(), "Cache-Control": "no-store" } });
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code");
  const abgelehnt = url.searchParams.get("error_description") || url.searchParams.get("error") || url.searchParams.get("error_reason");

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: zustand } = state
    ? await admin.from("social_oauth_states").select("*").eq("state", state).maybeSingle()
    : { data: null };
  if (!zustand) {
    return new Response("Anmeldung ungültig oder abgelaufen. Bitte im CRM erneut starten.", { status: 400 });
  }
  // einmalig verwenden
  await admin.from("social_oauth_states").delete().eq("state", state);
  const heim = zustand.rueckkehr_url as string;

  if (abgelehnt || !code) return zurueck(heim, { fehler: abgelehnt || "Anmeldung abgebrochen." });
  if (Date.now() - new Date(zustand.created_at).getTime() > 15 * 60_000) {
    return zurueck(heim, { fehler: "Die Anmeldung hat zu lange gedauert. Bitte erneut versuchen." });
  }

  try {
    const redirectUri = `${Deno.env.get("SUPABASE_URL")}/functions/v1/social-callback`;
    const konten = await verbinde(zustand.plattform, code, redirectUri);
    for (const k of konten) {
      const { data: konto, error } = await admin.from("social_accounts").upsert({
        plattform: zustand.plattform, extern_id: k.extern_id, typ: k.typ, name: k.name, bild_url: k.bild_url ?? null,
        status: "verbunden", status_hinweis: null, laeuft_ab_am: k.laeuft_ab_am, verbunden_von: zustand.user_id,
      }, { onConflict: "plattform,extern_id" }).select("id").single();
      if (error || !konto) throw new Error(error?.message || "Konto konnte nicht gespeichert werden.");
      const { error: tokenFehler } = await admin.from("social_account_tokens").upsert({
        account_id: konto.id,
        access_token: k.tokens.access_token, refresh_token: k.tokens.refresh_token ?? null,
        access_laeuft_ab_am: k.tokens.access_laeuft_ab_am ?? null, refresh_laeuft_ab_am: k.tokens.refresh_laeuft_ab_am ?? null,
        scopes: k.tokens.scopes ?? null, updated_at: new Date().toISOString(),
      }, { onConflict: "account_id" });
      if (tokenFehler) throw new Error(tokenFehler.message);
    }
    return zurueck(heim, { verbunden: zustand.plattform, anzahl: String(konten.length) });
  } catch (e) {
    console.error("[social-callback]", (e as Error).message);
    return zurueck(heim, { fehler: (e as Error).message });
  }
});
