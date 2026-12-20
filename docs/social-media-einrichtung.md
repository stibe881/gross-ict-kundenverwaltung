# Social Media: Einrichtung

Das Modul sendet Beiträge an Facebook-Seiten, LinkedIn und TikTok. Dafür braucht jede Plattform eine eigene
«App» (Entwicklerkonto), die den Zugriff erlaubt. Das ist bei allen drei Anbietern Pflicht und lässt sich nicht
umgehen. Der Aufwand ist einmalig.

## Was geht, was nicht

| | Text | Link | Bilder | Video | Hinweis |
|---|---|---|---|---|---|
| Facebook-Seite | ja | ja (Vorschaukarte) | bis 10 | 1 | Nur Seiten, keine privaten Profile (Facebook erlaubt das nicht). |
| LinkedIn-Profil | ja | ja (Artikelkarte) | bis 9 | noch nicht | Anmeldung gilt rund 60 Tage, danach neu verbinden. Firmenseiten brauchen einen Antrag bei LinkedIn (siehe unten). |
| TikTok | Beschreibung | – | – | genau 1 (bis 64 MB) | Ohne Prüfung durch TikTok nur **private** Beiträge («Nur ich»). |

## 1. Datenbank und Functions

1. Migration `supabase/migrations/20270102_social_media.sql` im SQL Editor ausführen.
2. Functions deployen:
   ```
   npx supabase functions deploy social-api social-callback social-scheduler
   ```
   (`social-callback` und `social-scheduler` laufen ohne JWT-Prüfung der Plattform, das steht in `supabase/config.toml`;
   der Zeitplaner prüft den Service-Role-Key selbst.)
3. Zeitplaner einrichten (SQL Editor, einmalig; den Service-Role-Key aus *Project Settings → API* einsetzen):
   ```sql
   create extension if not exists pg_cron;
   create extension if not exists pg_net;
   select cron.schedule('social-scheduler', '* * * * *', $$
     select net.http_post(
       url     := 'https://bvluvvyvftygnxtmboxw.supabase.co/functions/v1/social-scheduler',
       headers := jsonb_build_object('Authorization', 'Bearer DEIN_SERVICE_ROLE_KEY', 'Content-Type', 'application/json'),
       body    := '{}'::jsonb
     );
   $$);
   ```
   Ohne Zeitplaner funktioniert «Jetzt posten», geplante Beiträge werden aber nicht gesendet.

**Rückkehr-Adresse für alle drei Plattformen:**
`https://bvluvvyvftygnxtmboxw.supabase.co/functions/v1/social-callback`

## 2. Facebook

1. <https://developers.facebook.com> → *Meine Apps → App erstellen* (Typ «Business»).
2. Produkt **Facebook Login** hinzufügen; unter *Gültige OAuth-Weiterleitungs-URIs* die Rückkehr-Adresse eintragen.
3. Die App bleibt im **Entwicklungsmodus**. Für Ihre eigenen Seiten genügt das: Wer in der App die Rolle
   Admin/Entwickler/Tester hat, darf `pages_show_list`, `pages_manage_posts` und `pages_read_engagement` ohne
   App-Review nutzen. Sie müssen Admin der Facebook-Seite sein.
4. Secrets setzen: `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` (*Einstellungen → Grundlegendes*).

## 3. LinkedIn

1. <https://www.linkedin.com/developers/apps> → *Create app*. Sie brauchen dafür eine LinkedIn-Unternehmensseite.
2. Reiter *Products*: **Share on LinkedIn** und **Sign In with LinkedIn using OpenID Connect** hinzufügen
   (beide ohne Antrag).
3. Reiter *Auth*: die Rückkehr-Adresse unter *Authorized redirect URLs* eintragen.
4. Secrets setzen: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`.
5. Firmenseiten statt Profil: LinkedIn verlangt dafür das Produkt *Community Management API* (Antrag, Prüfung).
   Wenn freigegeben: Secret `LINKEDIN_SCOPES` auf `openid profile w_member_social w_organization_social r_organization_admin`
   setzen und das Konto neu verbinden.

## 4. TikTok

1. <https://developers.tiktok.com> → *Manage apps → Connect an app*.
2. Produkte **Login Kit** und **Content Posting API** hinzufügen. Scopes: `user.info.basic`, `video.publish`.
3. Rückkehr-Adresse bei *Redirect URI* eintragen.
4. Secrets setzen: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.
5. **Wichtig:** Solange TikTok die App nicht geprüft hat (*Audit*), kann nur ein als Tester eingetragenes Konto
   verbinden und Beiträge sind nur privat. Für öffentliche Beiträge muss die App bei TikTok zur Prüfung eingereicht
   werden (Demo-Video des Ablaufs nötig).

## 5. Secrets setzen

```
npx supabase secrets set FACEBOOK_APP_ID=… FACEBOOK_APP_SECRET=…
npx supabase secrets set LINKEDIN_CLIENT_ID=… LINKEDIN_CLIENT_SECRET=…
npx supabase secrets set TIKTOK_CLIENT_KEY=… TIKTOK_CLIENT_SECRET=…
```

Optional:

| Secret | Wofür |
|---|---|
| `SOCIAL_APP_URLS` | Erlaubte Rückkehr-Adressen der App, kommagetrennt. Standard: `https://portal.gross-ict.ch,http://localhost:8081` |
| `FACEBOOK_GRAPH_VERSION` | Facebook-Schnittstellenversion, Standard `v23.0` |
| `LINKEDIN_API_VERSION` | LinkedIn-Version `JJJJMM`, Standard `202606`. Meldet LinkedIn «NONEXISTENT_VERSION», hier die aktuelle Version eintragen. |

## 6. Konten verbinden

Im CRM: *Social Media → Konten → Verbinden*. Sie werden zur Plattform geleitet, bestätigen dort und landen wieder
im CRM. Verbinden funktioniert am zuverlässigsten im Web-Portal. Das CRM speichert nur den Zugangsschlüssel,
nie Ihr Passwort. Die Schlüssel liegen in einer Tabelle, die die App nicht lesen kann (nur die Functions).

## Fehlersuche

- **«Die App dieser Plattform ist noch nicht eingerichtet»**: Secrets fehlen (Abschnitt 5).
- **Facebook liefert keine Seite**: bei der Anmeldung die Seite auswählen; Sie müssen Seiten-Admin sein.
- **Beitrag steht auf «Fehler»**: die Meldung der Plattform steht beim Beitrag, dort auch «Erneut versuchen».
- **Konto «Abgelaufen»**: unter *Konten → Neu verbinden*.
- Logs: Supabase → Edge Functions → `social-api`, `social-callback`, `social-scheduler`.
