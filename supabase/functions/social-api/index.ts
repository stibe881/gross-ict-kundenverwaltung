// Aktionen der App für das Social-Media-Modul (nur admin/administration):
//   { action: "oauth_start", plattform, rueckkehr? }  -> { url }  (Browser dorthin schicken)
//   { action: "publish_now", postId }                  -> sendet alle Ziele des Beitrags sofort
//   { action: "disconnect", accountId }                -> Konto samt Token entfernen
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { corsHeaders, pruefeMitarbeiter } from "../_shared/sicherheit.ts";
import { appZugang, autorisierungsUrl, PlattformFehler } from "../_shared/social-plattformen.ts";
import { verarbeite } from "../_shared/social-verarbeitung.ts";

const ROLLEN = ["admin", "administration"];
const PLATTFORMEN = ["facebook", "linkedin", "tiktok"];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** Nur Adressen der eigenen App sind als Rückkehrziel erlaubt (kein offener Redirect). */
function erlaubteRueckkehr(wunsch: unknown): string {
  const erlaubt = (Deno.env.get("SOCIAL_APP_URLS") || "https://portal.gross-ict.ch,http://localhost:8081")
    .split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  const standard = `${erlaubt[0]}/social-media`;
  if (typeof wunsch !== "string") return standard;
  try {
    const u = new URL(wunsch);
    return erlaubt.includes(u.origin) ? `${u.origin}${u.pathname}` : standard;
  } catch {
    return standard;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Nur POST erlaubt." }, 405);

  const { fehler, userId } = await pruefeMitarbeiter(req, ROLLEN);
  if (fehler) return fehler;

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const body = await req.json().catch(() => ({}));

    if (body.action === "oauth_start") {
      const plattform = String(body.plattform || "");
      if (!PLATTFORMEN.includes(plattform)) return json({ error: "Unbekannte Plattform." }, 400);
      appZugang(plattform as any); // wirft verständlich, wenn die Secrets fehlen
      const state = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
      await admin.from("social_oauth_states").delete().lt("created_at", new Date(Date.now() - 3_600_000).toISOString());
      const { error } = await admin.from("social_oauth_states").insert({
        state, user_id: userId, plattform, rueckkehr_url: erlaubteRueckkehr(body.rueckkehr),
      });
      if (error) return json({ error: error.message }, 500);
      const redirectUri = `${Deno.env.get("SUPABASE_URL")}/functions/v1/social-callback`;
      return json({ url: autorisierungsUrl(plattform as any, state, redirectUri), redirectUri });
    }

    if (body.action === "publish_now") {
      const postId = String(body.postId || "");
      if (!postId) return json({ error: "postId fehlt." }, 400);
      // Serverzeit statt Geräteuhr: ein vorgehendes Handy dürfte den Beitrag sonst nicht blockieren
      await admin.from("social_posts").update({ geplant_am: new Date().toISOString() }).eq("id", postId).eq("status", "geplant");
      const r = await verarbeite(admin, { postId, limit: 10 });
      return json(r);
    }

    if (body.action === "disconnect") {
      const accountId = String(body.accountId || "");
      if (!accountId) return json({ error: "accountId fehlt." }, 400);
      // Tokens folgen per ON DELETE CASCADE; noch nicht gesendete Ziele entfallen ebenfalls
      const { error } = await admin.from("social_accounts").delete().eq("id", accountId);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    return json({ error: "Unbekannte Aktion." }, 400);
  } catch (e) {
    const status = e instanceof PlattformFehler ? 400 : 500;
    return json({ error: (e as Error).message || "Unbekannter Fehler." }, status);
  }
});
