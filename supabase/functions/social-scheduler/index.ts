// Zeitplaner: sendet jede Minute alle fälligen Beiträge (aufgerufen per pg_cron, siehe Migration).
// Nur mit dem Service-Role-Key aufrufbar.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { verarbeite } from "../_shared/social-verarbeitung.ts";

function gleich(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || !gleich(token, service)) {
    return new Response(JSON.stringify({ error: "Nicht erlaubt." }), { status: 401, headers: { "Content-Type": "application/json" } });
  }
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, service, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const r = await verarbeite(admin, { limit: 6 });
    return new Response(JSON.stringify(r), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    console.error("[social-scheduler]", (e as Error).message);
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
