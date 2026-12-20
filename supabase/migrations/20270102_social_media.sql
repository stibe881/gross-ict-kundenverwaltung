-- Social-Media-Modul: Konten (Facebook, LinkedIn, TikTok) verbinden, Beiträge planen
-- und veröffentlichen. Pro Plattform kann ein eigener Text hinterlegt werden.
--
-- Zugriff: Rollen admin und administration. Portal-Kunden haben keinen Zugriff.
-- Zugangs-Token liegen in einer eigenen Tabelle OHNE Policies: nur die Edge
-- Functions (service_role) können sie lesen, die App nie.

CREATE SCHEMA IF NOT EXISTS private;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.social_berechtigt() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.users u
           WHERE u.id = auth.uid()
             AND COALESCE(u.is_active, true)
             AND u.roles && ARRAY['admin', 'administration']
         )
     AND NOT EXISTS (SELECT 1 FROM public.customer_portal_users p WHERE p.id = auth.uid())
$$;
REVOKE ALL ON FUNCTION private.social_berechtigt() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.social_berechtigt() TO authenticated;

-- ── Verbundene Konten (nur Anzeigedaten, keine Token) ───────────────────
CREATE TABLE IF NOT EXISTS public.social_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plattform text NOT NULL CHECK (plattform IN ('facebook', 'linkedin', 'tiktok')),
  extern_id text NOT NULL,                 -- Seiten-ID, Person/Organisation (URN), TikTok open_id
  typ text NOT NULL DEFAULT 'profil',      -- seite | profil | organisation | creator
  name text NOT NULL,
  bild_url text,
  status text NOT NULL DEFAULT 'verbunden' CHECK (status IN ('verbunden', 'abgelaufen', 'fehler')),
  status_hinweis text,
  laeuft_ab_am timestamptz,                -- Ende der Anmeldung (null = läuft nicht ab)
  verbunden_von uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plattform, extern_id)
);

-- ── Zugangs-Token (nur service_role) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.social_account_tokens (
  account_id uuid PRIMARY KEY REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  access_token text NOT NULL,
  refresh_token text,
  access_laeuft_ab_am timestamptz,
  refresh_laeuft_ab_am timestamptz,
  scopes text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.social_account_tokens ENABLE ROW LEVEL SECURITY;  -- bewusst keine Policy
REVOKE ALL ON public.social_account_tokens FROM anon, authenticated;

-- ── Einmal-Zustände für die Anmeldung bei den Plattformen ───────────────
CREATE TABLE IF NOT EXISTS public.social_oauth_states (
  state text PRIMARY KEY,
  user_id uuid NOT NULL,
  plattform text NOT NULL,
  rueckkehr_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.social_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.social_oauth_states FROM anon, authenticated;

-- ── Beiträge ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.social_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titel text,
  text text NOT NULL DEFAULT '',
  link_url text,
  medien jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{url, pfad, typ: 'bild'|'video', name, groesse}]
  status text NOT NULL DEFAULT 'entwurf' CHECK (status IN ('entwurf', 'geplant')),
  geplant_am timestamptz,                      -- Zeitpunkt der Veröffentlichung (bei «geplant»)
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS social_posts_geplant_idx ON public.social_posts (geplant_am) WHERE status = 'geplant';

-- ── Ziele: ein Beitrag geht an ein oder mehrere Konten ──────────────────
CREATE TABLE IF NOT EXISTS public.social_post_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.social_accounts(id) ON DELETE CASCADE,
  text text,                                   -- null = Text des Beitrags übernehmen
  optionen jsonb NOT NULL DEFAULT '{}'::jsonb, -- z.B. {"sichtbarkeit": "SELF_ONLY"} bei TikTok
  status text NOT NULL DEFAULT 'geplant' CHECK (status IN ('geplant', 'wird_gesendet', 'veroeffentlicht', 'fehler')),
  extern_id text,
  extern_url text,
  fehler text,
  versuche integer NOT NULL DEFAULT 0,
  gestartet_am timestamptz,
  veroeffentlicht_am timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, account_id)
);
CREATE INDEX IF NOT EXISTS social_targets_status_idx ON public.social_post_targets (status);

-- ── Zugriff ─────────────────────────────────────────────────────────────
ALTER TABLE public.social_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_post_targets ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY social_accounts_lesen ON public.social_accounts FOR SELECT TO authenticated
    USING (private.social_berechtigt());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY social_posts_alle ON public.social_posts FOR ALL TO authenticated
    USING (private.social_berechtigt()) WITH CHECK (private.social_berechtigt());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY social_targets_alle ON public.social_post_targets FOR ALL TO authenticated
    USING (private.social_berechtigt()) WITH CHECK (private.social_berechtigt());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Fällige Ziele atomar beanspruchen ───────────────────────────────────
-- Verhindert Doppelveröffentlichungen, wenn «Jetzt posten» und der Zeitplaner
-- gleichzeitig laufen. Ziele, die länger als 15 Minuten «wird_gesendet» sind,
-- werden NICHT erneut gesendet (der Beitrag könnte schon online sein), sondern
-- als Fehler markiert.
CREATE OR REPLACE FUNCTION public.social_beanspruchen(p_post_id uuid DEFAULT NULL, p_limit integer DEFAULT 10)
RETURNS SETOF public.social_post_targets
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.social_post_targets
     SET status = 'fehler',
         fehler = 'Zeitüberschreitung beim Senden. Bitte auf der Plattform prüfen, ob der Beitrag online ist, bevor Sie es erneut versuchen.'
   WHERE status = 'wird_gesendet' AND gestartet_am < now() - interval '15 minutes';

  RETURN QUERY
  UPDATE public.social_post_targets t
     SET status = 'wird_gesendet', gestartet_am = now(), versuche = t.versuche + 1, fehler = NULL
   WHERE t.id IN (
     SELECT t2.id
       FROM public.social_post_targets t2
       JOIN public.social_posts p ON p.id = t2.post_id
      WHERE t2.status = 'geplant'
        AND p.status = 'geplant'
        AND p.geplant_am <= now()
        AND (p_post_id IS NULL OR p.id = p_post_id)
      ORDER BY p.geplant_am
      LIMIT p_limit
        FOR UPDATE OF t2 SKIP LOCKED
   )
  RETURNING t.*;
END $$;
REVOKE ALL ON FUNCTION public.social_beanspruchen(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.social_beanspruchen(uuid, integer) TO service_role;

-- ── Speicher für Bilder und Videos ──────────────────────────────────────
-- Öffentlich lesbar, weil Facebook die Dateien über ihre Adresse abholt.
-- Die Dateinamen sind zufällig und werden nur in Beiträgen verlinkt.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('social-media', 'social-media', true, 104857600,
        ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'])
ON CONFLICT (id) DO NOTHING;

DO $$ BEGIN
  CREATE POLICY social_media_schreiben ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'social-media' AND private.social_berechtigt());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY social_media_aendern ON storage.objects FOR UPDATE TO authenticated
    USING (bucket_id = 'social-media' AND private.social_berechtigt());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY social_media_loeschen ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'social-media' AND private.social_berechtigt());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Zeitplaner: jede Minute fällige Beiträge senden ─────────────────────
-- Einmalig im SQL Editor ausführen (Service-Role-Key aus Project Settings → API
-- einsetzen; er gehört NICHT in dieses Repository):
--
--   create extension if not exists pg_cron;
--   create extension if not exists pg_net;
--   select cron.schedule('social-scheduler', '* * * * *', $$
--     select net.http_post(
--       url     := 'https://bvluvvyvftygnxtmboxw.supabase.co/functions/v1/social-scheduler',
--       headers := jsonb_build_object('Authorization', 'Bearer DEIN_SERVICE_ROLE_KEY', 'Content-Type', 'application/json'),
--       body    := '{}'::jsonb
--     );
--   $$);
