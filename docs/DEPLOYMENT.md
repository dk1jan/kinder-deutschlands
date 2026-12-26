# DEPLOYMENT

## Server (Stand 23.10.2026)

Ubuntu 24.04, 8 Kerne, 31 GB RAM, ~318 GB frei · Plesk Obsidian 18.0.80 · Docker 29.8, Compose v5 · Portainer CE (lts) auf :9000 · IP 87.106.12.248 · Domain: `kinder-deutschlands.de` (eigene Plesk-Domain auf demselben Server, nginx-Block `deploy/plesk-nginx.conf` → `127.0.0.1:3120`; `www` leitet per 301 auf die Hauptdomain). `APP_URL` muss exakt `https://kinder-deutschlands.de` sein – ohne Schrägstrich am Ende (sonst stimmt `ORIGIN` nicht). Bis 23.10.2026 lief die Testdomain `kinder.jan-krueger.org`; sie wurde gelöscht (keine aktiven Nutzer, D-083).
Belegt und tabu: UDP 10000 (Jitsi), TCP/UDP 40000–40100 (MiroTalk), viele TCP-Ports 3001–9080. Kinder Deutschlands nutzt nur `127.0.0.1:3120`.

## So kommt ein Update auf den Server (automatisch)

1. Commit auf `main` → GitHub Actions: Typprüfung, Unit-/DB-Tests, End-to-End-Test.
2. Nur wenn alles grün: Image `ghcr.io/dk1jan/kinder-deutschlands-web:sha-<commit>` bauen.
3. Branch `deploy` bekommt die Compose-Datei mit genau diesem Image.
4. Portainer sieht den neuen Commit (alle 5 Min) und startet den Stack neu.
5. Beim Start sichert `web` die DB (falls Migrationen anstehen), migriert und startet. Bei Fehler startet `web` nicht, Daten bleiben unverändert.

Rückrollen: in GitHub den vorherigen Lauf von „build-deploy“ erneut starten oder einen alten Commit auf `main` per Revert zurückholen.

## Einmalige Einrichtung (Jan)

### 1. GHCR-Paket öffentlich schalten (nach dem ersten grünen Lauf)
GitHub → Profil → Packages → `kinder-deutschlands-web` → Package settings → Change visibility → **Public**.

### 2. Plesk
1. Websites & Domains → Domain `kinder-deutschlands.de` hinzufügen; DNS: A-Eintrag auf die Server-IP (kein AAAA), `www` als CNAME auf die Hauptdomain.
2. SSL/TLS-Zertifikate → Let's Encrypt für `kinder-deutschlands.de` **und** `www.kinder-deutschlands.de` (Haken „Domainname mit www-Präfix sichern“), inkl. „Redirect HTTP → HTTPS“. Per SSH: `plesk bin extension --exec letsencrypt cli.php -d kinder-deutschlands.de -d www.kinder-deutschlands.de -m <E-Mail>`.
3. nginx-Block: Inhalt von `deploy/plesk-nginx.conf` nach `/var/www/vhosts/system/kinder-deutschlands.de/conf/vhost_nginx.conf` schreiben, dann `/usr/local/psa/admin/bin/httpdmng --reconfigure-domain kinder-deutschlands.de && nginx -t`. Keine Docker-Proxyregel zusätzlich anlegen – nie beides gleichzeitig.

### 3. Geheimnisse erzeugen (per SSH)
```bash
echo "APP_SECRET=$(openssl rand -hex 32)"; echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
```
Werte nur in Portainer eintragen, nirgends sonst speichern. `APP_SECRET` nie ändern.

### 4. Portainer-Stack
Stacks → Add stack → Name `kinder-deutschlands` → **Repository**:
- Repository URL: `https://github.com/dk1jan/kinder-deutschlands`
- Repository reference: `refs/heads/deploy`
- Compose path: `docker-compose.yml`
- GitOps updates: **an**, Mechanism **Polling**, Interval **5m**, „Re-pull image“ an
- Environment variables (je genau ein `=`): `APP_URL=https://kinder-deutschlands.de`, `APP_SECRET=…`, `POSTGRES_PASSWORD=…`
- Deploy the stack

### 5. Ersten Admin anlegen
Portainer → Containers → `kinder-deutschlands-web-1` → Logs → Einmal-Token kopieren → `https://kinder-deutschlands.de/setup` öffnen. Token ändert sich bei jedem Neustart, bis die Einrichtung abgeschlossen ist.

### 6. Optional: Notfall-Update-Befehl
Siehe Kopf von `deploy/update.sh` (Portainer-Access-Token nötig). Aufruf: `bash /opt/kinder-deutschlands/update.sh`.

## Prüfen

```bash
curl -fsS http://127.0.0.1:3120/readyz && echo
docker logs --tail 50 kinder-deutschlands-web-1
docker logs --tail 20 kinder-deutschlands-backup-1
ls -lh /var/lib/docker/volumes/kinder-deutschlands_backups/_data/
```

## Wiederherstellen einer Sicherung

```bash
# Beispiel: neueste tägliche Sicherung zurückspielen (überschreibt die aktuelle Datenbank!)
docker stop kinder-deutschlands-web-1
F=$(ls -t /var/lib/docker/volumes/kinder-deutschlands_backups/_data/daily-*.dump | head -1)
docker exec -i kinder-deutschlands-db-1 pg_restore -U kd -d kd --clean --if-exists --no-owner < "$F"
docker start kinder-deutschlands-web-1
```
Kontolöschungen werden zusätzlich in `/backups/deletions.log` (Sicherungs-Volume, nicht in der DB) vermerkt. Beim Start wendet die App diese Liste automatisch erneut an – nach einer Wiederherstellung sind gelöschte Konten also sofort wieder gelöscht (Log-Zeile „Löschliste: … erneut gelöscht“). Nichts von Hand nötig.

## Zweite Sicherung außerhalb des Servers (D-100)
**Einrichten:** SFTP-Speicher bei einem anderen Anbieter als dem Server (Rechenzentrum in der EU) buchen → Verwaltung → **Sicherung** → Server, Port, Benutzer, Ordner, Passwort eintragen, eigenes Sicherungspasswort (mind. 16 Zeichen) festlegen → **Speichern und Probe machen** → **Jetzt übertragen**. Anbieter unter Verwaltung → Rechtstexte eintragen. Sicherungspasswort und `APP_SECRET` (Portainer → Stack → Environment variables) im Passwortmanager aufbewahren, nicht nur auf dem Server.

**Wiederherstellen auf einem neuen Server** (Stack vorher in Portainer anlegen, mit demselben `APP_SECRET`; ersetzt alle Daten im Stack):
```bash
cd /root
for f in umzug.sh wiederherstellen.sh; do curl -fsSLO https://raw.githubusercontent.com/dk1jan/kinder-deutschlands/main/deploy/$f; done
bash wiederherstellen.sh
```
Das Skript fragt Zugang und Sicherungspasswort ab, zeigt den Fingerabdruck des Speicher-Servers und verlangt vor dem Überschreiben ein „ja“. Danach DNS, Plesk und Ports wie unter „Umzug“.

## Bilder (Volume `media`)
Hochgeladene Bilder liegen im Volume `media` (`/data/media` im Web-Container). Der Container `backup` packt sie täglich nach `/backups/media-*.tar.gz` (letzte 3 bleiben). Wiederherstellen:
```bash
F=$(ls -t /var/lib/docker/volumes/kinder-deutschlands_backups/_data/media-*.tar.gz | head -1)
docker run --rm -v kinder-deutschlands_media:/m -v "$F":/b.tgz:ro alpine sh -c 'tar -xzf /b.tgz -C /m'
```

## Chat (ab Abschnitt 4)
Nichts von Hand: Der Stack enthält den Container `synapse`. Die App schreibt dessen Konfiguration beim Start in das Volume `synapse-config` und legt die Datenbank `synapse` an; Synapse startet sich bei Änderungen selbst neu (Log: „Konfiguration geändert – Neustart“). Kein eigener Port, keine Plesk-Änderung – Browser erreichen den Chat über die App.

Prüfen: Verwaltung → Übersicht → „Chat-Server“ = „In Ordnung“. Logs: `docker logs --tail 50 kinder-deutschlands-synapse-1`.

Chat-Datenbank wiederherstellen (überschreibt den aktuellen Chat-Stand!):
```bash
docker stop kinder-deutschlands-synapse-1
F=$(ls -t /var/lib/docker/volumes/kinder-deutschlands_backups/_data/chat-*.dump | head -1)
docker exec -i kinder-deutschlands-db-1 pg_restore -U kd -d synapse --clean --if-exists --no-owner < "$F"
docker start kinder-deutschlands-synapse-1
```
Chat-Medien (verschlüsselt): `chatmedien-*.tar.gz` analog zu den Bildern in das Volume `kinder-deutschlands_synapse-data` (Ordner `media_store`) entpacken.

## Anrufe / TURN (ab Abschnitt 7)
Der Stack enthält den Container `turn` (coturn, Host-Netz). Konfiguration schreibt die App ins Volume `synapse-config` (`turnserver.conf`), Neustart bei Änderung automatisch. Nötig ist nur, dass diese Ports am Server von außen erreichbar und frei sind:

| Port | Protokoll | Zweck |
|---|---|---|
| 3479 | UDP + TCP | TURN (bewusst nicht 3478, falls Plesk/anderes dort lauscht) |
| 49160–49200 | UDP | Medien-Relay |

Prüfen auf dem Server:
```bash
ss -lunpt | grep -E ':3479|:4916|:4917|:4918|:4919|:4920' ; docker logs --tail 30 kinder-deutschlands-turn-1
```
Falls eine Firewall aktiv ist (ufw / IONOS-Cloud-Firewall), diese Ports freigeben, z. B. `ufw allow 3479 && ufw allow 49160:49200/udp`. Hostname = Host aus `APP_URL` (muss auf die öffentliche IP zeigen). Abschalten: `TURN_ENABLED=false`.

## Gruppenanrufe / LiveKit (D-072)
Container `livekit` (Medienserver). Konfiguration schreibt die App (`livekit.yaml` im Volume `synapse-config`), Neustart bei Änderung automatisch. Der Signalweg läuft über die App (`/livekit/rtc`), dafür ist **nichts** in Plesk zu ändern. Von außen erreichbar sein muss nur:

| Port | Protokoll | Zweck |
|---|---|---|
| 49210 | UDP | Medien (Bild/Ton, verschlüsselt) |
| 49210 | TCP | Ausweichweg, wenn UDP gesperrt ist |

Prüfen auf dem Server:
```bash
ss -lunpt | grep 49210 ; docker logs --tail 30 kinder-deutschlands-livekit-1
```
Firewall (ufw / IONOS-Cloud-Firewall) nur falls aktiv: `ufw allow 49210` bzw. in der IONOS-Firewall 49210 UDP und TCP freigeben. Abschalten: `LIVEKIT_ENABLED=false` (Knöpfe verschwinden). Falsche öffentliche Adresse (z. B. hinter NAT): `LIVEKIT_NODE_IP` setzen.

Neuer Dienst `init` (läuft beim Start einmal und beendet sich): macht die Volumes `media` und `backups` für die App beschreibbar. In Portainer erscheint er als „exited (0)“ – das ist richtig.

Lokale Browsertests nach dem Rauchtest – Chat-Schlüssel aus dem Passwort: `… python3 scripts/chatkey-check.py`; Barrierefreiheit: `TEST_DATABASE_URL=… python3 scripts/a11y-check.py` (axe-core, WCAG 2.1 AA). Schalter je Funktion in Startstellung (D-098): `TEST_DATABASE_URL=… python3 scripts/funktionen-check.py [ordner]`; der Rauchtest schaltet danach alle Bereiche ein, damit die übrigen Prüfskripte sie erreichen. Menü (Computer + Handy-Blatt, optional Bildschirmfotos): `TEST_DATABASE_URL=… python3 scripts/menu-check.py [ordner]`. Live-Standort im Chat (zwei Handys, echter Chat-Server): `TEST_DATABASE_URL=… SYNAPSE_PYTHON=… python3 scripts/live-check.py [ordner]`. GPS-Route (simulierter Spaziergang): `TEST_DATABASE_URL=… python3 scripts/route-gps-check.py [ordner]`. Anruftest (zwei Browser, künstliche Kamera, plus Chat-Suche): `TEST_DATABASE_URL=… SYNAPSE_PYTHON=/opt/synvenv/bin/python python3 scripts/call-check.py`. Gruppenanruf (drei Browser, echter Medienserver): Rauchtest und `scripts/groupcall-check.py` jeweils mit `LIVEKIT_BIN=/pfad/livekit-server` (Release v1.13.7).

## E-Mail-Versand einrichten (Pflicht für Registrierung und Passwort-Zurücksetzen)
1. Plesk → `kinder-deutschlands.de` → **E-Mail-Adressen** → **E-Mail-Adresse erstellen**: `noreply@kinder-deutschlands.de`, starkes Passwort.
2. Plattform → **Verwaltung → Einstellungen** → E-Mail-Versand: Mailserver `kinder-deutschlands.de`, Port `587`, Absender und Benutzername `noreply@kinder-deutschlands.de`, Passwort → **Speichern und Verbindung prüfen**.
3. **Test-E-Mail an mich senden**. Landet sie im Spam: Plesk → Mail-Einstellungen → DKIM aktivieren (SPF/DMARC prüfen).
Das Passwort liegt nur verschlüsselt in der Datenbank (Schlüssel aus `APP_SECRET`) und wird nie angezeigt. Wird `APP_SECRET` geändert, muss es neu eingegeben werden.
Rückfall: Ist in der Verwaltung nichts gespeichert, gelten die Portainer-Variablen `SMTP_*` (siehe Tabelle unten). Nicht nötig, wenn die Verwaltung genutzt wird.

## Karte und Datenabrufe (ab Abschnitt 2)
Läuft von selbst. Nach dem ersten Ausrollen holt die App nacheinander: Regionen (VG250, Stadtteile), dann die Kartenkacheln (~1,5 GB in das Volume `tiles`, wenige Minuten), dann die Orte (Spielplätze, Toiletten …, je nach Overpass-Auslastung 5–30 Minuten). Stand sichtbar unter **Verwaltung → Daten und Orte**; dort auch „Jetzt abrufen“ und „Pausieren“.
- Speicher: `tiles` war ≈ 1,5 GB (HB+NI). **Seit 24.10. (Migration 0017, D-068/D-084) ganz Deutschland** – Größe erst nach dem ersten Lauf bekannt (Schätzung ≥ 10 GB), beim Erneuern kurz dieselbe Menge zusätzlich. Die alte Karte bleibt sichtbar, bis der neue Ausschnitt fertig ist (Höchstdauer 2 Std.). Prüfen: Verwaltung → Daten → Kartenhintergrund; `df -h /var/lib/docker`.
- Arbeitsspeicher: Web-Container bis 6 GB (osmium filtert den Deutschland-Auszug, F-022; Node selbst 1,5 GB).
- Ausgehende Verbindungen des Web-Containers: download.geofabrik.de (OSM-Auszug), overpass-api.de (+ Ausweichserver, Rückfall und Stadtteile), sgx.geodatenzentrum.de, build.protomaps.com, opendata.lgln.niedersachsen.de (Luftbild), opendata.dwd.de (Unwetterwarnungen, alle 5 Min. eine Verzeichnisliste, neue Pakete ~100 KB), optional ibasemaps-api.arcgis.com, **api.brightsky.dev (Regenradar, F-057; Port 443, nur bei Bedarf und nur Punkte auf ~1 km gerundet)**. Beim Kartenaufruf der Besucher: keine direkten Anfragen an Dritte.
- Luftbild Bremen: Verwaltung → Einstellungen → Esri-API-Schlüssel (optional).
- Abruffehler prüfen: Meldung in Verwaltung → Daten und Orte. Netz testen: `docker exec kinder-deutschlands-web-1 wget -qO- "https://sgx.geodatenzentrum.de/wfs_vg250?service=WFS&request=GetCapabilities" | head -c 200`
- **Orte aus dem Deutschland-Auszug (F-022):** Seit 21.10. holt die App die OSM-Orte nicht mehr per Overpass (überlastet, für automatische Abrufe nicht gedacht), sondern lädt einmal pro Woche `germany-latest.osm.pbf` von Geofabrik (~4,5 GB, MD5 geprüft) nach `/data/tiles/osm-auszug/` (Volume `tiles`) und wertet ihn mit `osmium` im Container aus. Der erste Abruf nach dem Ausrollen dauert dadurch einige Minuten länger (Download + Filtern), alle weiteren Quellen nutzen dasselbe Ergebnis. Platz: dauerhaft ~5 GB, beim Erneuern kurz mehr (Prüfung: mindestens 12 GB frei). Overpass bleibt Rückfall. Schalter `OSM_SOURCE` (`auto` Standard, `overpass`, `datei`).
- **Overture (F-028):** Die Quelle „Indoorspielplätze, Kindermuseen, Kinderbauernhöfe (Overture)“ liest direkt aus den öffentlichen Overture-Dateien bei AWS (`overturemaps-us-west-2.s3.us-west-2.amazonaws.com`, nur HTTPS-Teilabrufe, keine Anmeldung, kein Zusatzprogramm). Zwischenspeicher je Ausgabe unter `/data/tiles/overture/` (wenige MB). Erster Lauf ca. 10 Min. nach dem Ausrollen von selbst.
- **Unwetterwarnungen (D-087):** eigener Takt im Web-Container, alle 5 Minuten, erster Abruf ~20 s nach dem Start. Der allererste Abruf übernimmt nur (keine Mitteilungsflut). Stand und Fehler: Seite `/warnungen` („Stand …“, Hinweis „Abruf verzögert“ nach 45 Min.). Prüfen: `docker logs kinder-deutschlands-web-1 2>&1 | grep warnungen`. Abschalten: `WARN_JOBS=off`.
- Nur zum Testen (nie in Produktion setzen): `DWD_URL`, `WARN_JOBS_MS`, `SCHEDULER=off`, `OVERPASS_URL`, `VG250_URL`, `PROTOMAPS_BUILDS_URL`, `PROTOMAPS_BUILD_BASE`, `PMTILES_BIN`, `OSM_EXTRACT_URL`, `OSM_DIR`, `OSMIUM_BIN`, `OVERTURE_URL`, `OVERTURE_DIR`.

## Veranstaltungen, Einrichtungen, Radar (ab Abschnitt 5)
Läuft von selbst im Web-Container, keine neuen Container oder Variablen.
- Zeitplan (jede Minute): fällige Erinnerungen; alle 10 Minuten: Familienradar (wöchentlich Mo ab 7 Uhr, täglich ab 7 Uhr) und Bitte um erneute Bestätigung abgelaufener Platzangaben.
- Radar per E-Mail nur, wenn SMTP eingerichtet ist; sonst nur Übersicht im Portal und – falls gewählt – Push ohne Inhalt.
- Einrichtungs-Kalender (ICS) erscheinen als Quelle `org-ics-…` unter **Verwaltung → Daten und Orte** (täglicher Abruf, „Jetzt abrufen“ möglich). Ausgehende Verbindung zur Kalender-Adresse der Einrichtung (gegen interne Adressen geschützt, max. 3 MB).
- Einrichtungen prüfen: **Verwaltung → Einrichtungen**. Redaktionelle Hinweise: **Verwaltung → Hinweise**.
- Abschnitt 6 (Marktplatz, Hilfe, Kompass, Einladungen): ebenfalls ohne neue Container/Variablen. Im selben Takt (alle 10 Min.): Suchaufträge, Ablauf von Anzeigen/Hilfe-Einträgen, Löschen vergangener Einladungen. Marktplatz-Bilder liegen im Volume `media` (Sicherung wie Community-Bilder). Kompass pflegen: **Verwaltung → Lebenslagen**.
- **Wetter bei Terminen (F-056/F-057, D-094/D-095):** im Takt „alle 5 Minuten“: Termine der nächsten 48 Stunden mit „Ich komme“/„Interessiert“ prüfen (Wetterwarnung ab Stufe 2 im Kreis, sonst Regen in der nächsten Stunde) → einmal Mitteilung je Person und Termin. Log: `grep '\[wetter\]'`. Migration `0022_wetter_termin.sql` läuft beim Start von selbst.
- Nur zum Testen (nie in Produktion setzen): `IMPORT_ALLOW_LOCAL=1`, `ANGEBOTE_JOBS=on`, `ANGEBOTE_JOBS_MS`.

## Umzug auf einen anderen Server (F-014)

Alter Server (als root):
```bash
curl -fsSL https://raw.githubusercontent.com/dk1jan/kinder-deutschlands/main/deploy/umzug.sh -o /root/umzug.sh
bash /root/umzug.sh export
scp /root/kd-umzug-*.tar root@NEUER-SERVER:/root/
```
Neuer Server (Docker + Portainer laufen; am besten vorher den Portainer-Token wie bei `update.sh` in `/opt/kinder-deutschlands/portainer.env` ablegen – dann legt das Skript den Stack selbst an):
```bash
curl -fsSL https://raw.githubusercontent.com/dk1jan/kinder-deutschlands/main/deploy/umzug.sh -o /root/umzug.sh
bash /root/umzug.sh import /root/kd-umzug-<Datum>.tar
```
Danach: DNS der Domain auf die neue IP, Plesk-Domain + nginx-Block (`deploy/plesk-nginx.conf`) + TLS (inkl. `www`), TURN-Ports 3479 UDP/TCP und 49160–49200 UDP, Gruppenanrufe 49210 UDP/TCP, Verwaltung → Daten → Kartenhintergrund „Jetzt abrufen“. Alten Stack erst stoppen, wenn der neue läuft. Die Umzugsdatei enthält `APP_SECRET` und Passwörter: nur per scp, danach auf beiden Servern `rm -f /root/kd-umzug-*.tar`.

## Datenabruf: „DNS vorübergehend nicht erreichbar“ (F-013)
Die Abrufe wiederholen sich bei DNS-Aussetzern automatisch (bis zu 5 Versuche, danach nächster Lauf mit wachsender Pause). Hält der Fehler an, prüfen:
```bash
docker exec kinder-deutschlands-web-1 node -e "require('dns').lookup('sgx.geodatenzentrum.de',(e,a)=>console.log(e?e.code:a))"
cat /etc/resolv.conf
```
Kommt dort ein Fehler, liegt es am DNS des Servers (nicht an der App). Sonderfall `EAI_AGAIN`, obwohl `nslookup` auf dem Server eine IPv4-Adresse zeigt (SERVFAIL nur für IPv6): Die App versucht es seit 21.10. automatisch nur über IPv4 (F-020).

## Falsches Zertifikat / „Nicht sicher“
Prüfen: `echo | openssl s_client -connect 87.106.12.248:443 -servername kinder-deutschlands.de 2>/dev/null | grep subject=` muss `CN = kinder-deutschlands.de` zeigen. Kommt ein anderes Zertifikat (z. B. `public-power.de`), fehlt der nginx-Block der Domain: `ls /var/www/vhosts/system/kinder-deutschlands.de/conf/` ist dann leer/fehlt. Lösung: Domain in Plesk neu anlegen (`plesk bin site --remove kinder-deutschlands.de`, dann in Websites & Domains neu hinzufügen), Let's Encrypt für Hauptdomain und `www` ausstellen, 301 auf HTTPS, nginx-Block aus `deploy/plesk-nginx.conf` einspielen.
Fehlt `www` im Zertifikat (`openssl s_client … -servername www.kinder-deutschlands.de | openssl x509 -noout -ext subjectAltName`), Zertifikat mit beiden Namen neu ausstellen (Befehl oben).

## Datenbank lehnt Passwort ab
Log zeigt `Anmeldung an der Datenbank abgelehnt (28P01)`: Das DB-Volume wurde mit einem anderen `POSTGRES_PASSWORD` angelegt. Solange noch keine Daten existieren:
```bash
docker rm -f kinder-deutschlands-web-1 kinder-deutschlands-backup-1 kinder-deutschlands-db-1
docker volume rm kinder-deutschlands_db kinder-deutschlands_backups
```
Danach Portainer → Stack → **Pull and redeploy**. Mit echten Daten stattdessen das Passwort in der DB angleichen (`ALTER USER kd PASSWORD …`), nie das Volume löschen.

## Geheimnisse
Niemals in Chats, Tickets oder Screenshots. Gelangen sie doch hinaus: neu erzeugen. `APP_SECRET` nach der Einrichtung zu ändern macht die 2FA unbrauchbar – dann Admin-2FA neu einrichten.

## Umgebungsvariablen

| Variable | Pflicht | Bedeutung |
|---|---|---|
| `APP_URL` | ja | öffentliche Adresse mit https |
| `APP_SECRET` | ja | ≥ 32 Zeichen, nie ändern (auch Chat-Geheimnisse werden daraus abgeleitet) |
| `POSTGRES_PASSWORD` | ja | Datenbankpasswort |
| `ALLOW_INDEXING` | nein | `true` erst beim echten Start |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | nein | nur Rückfall – normal in Verwaltung → Einstellungen |
| `SMTP_INSECURE_TLS` | nein | nur bei Zertifikatsfehler des Mailservers |
| `TURN_ENABLED` | nein | Standard `true`; `false` schaltet den TURN-Server für Anrufe ab |
| `TURN_HOST` | nein | Standard: Host aus `APP_URL` |
| `TURN_EXTERNAL_IP` | nein | nur nötig, wenn der Server hinter NAT steht (öffentliche IP) |
| `LIVEKIT_ENABLED` | nein | Standard `true`; `false` schaltet Gruppenanrufe ab |
| `LIVEKIT_NODE_IP` | nein | öffentliche IP für Gruppenanrufe, nur falls die automatische Ermittlung (DNS des APP_URL-Hosts) nicht stimmt |
| `LIVEKIT_MAX_PARTICIPANTS` | nein | Standard `25` Personen je Gruppenanruf |
| `OSM_SOURCE` | nein | `auto` (Standard: Deutschland-Auszug, Overpass als Rückfall), `overpass`, `datei` (F-022) |
| `WARN_JOBS` | nein | `off` schaltet den Abruf der Unwetterwarnungen ab (Standard an) |
| `BRIGHTSKY_URL` | nein | Regenradar (F-057): Standard `https://api.brightsky.dev`; eigene Bright-Sky-Instanz möglich (`brightsky-infrastructure`). Fällt der Dienst aus, entfällt nur der Regenhinweis – Warnungen und Termine laufen weiter. Prüfen: `docker logs kinder-deutschlands-web-1 2>&1 | grep '\[regen\]'`. Höchstens 400 Abrufe pro Stunde, 5 Minuten Zwischenspeicher |

## Domainwechsel später
Neue Domain in Plesk wie oben (Zertifikat inkl. `www`, nginx-Block), dann in Portainer `APP_URL` ändern (ohne `/` am Ende) und **Pull and redeploy** (bei Git-Stacks gibt es kein reines „Update“). Keine Codeänderung. Prüfen: `docker exec kinder-deutschlands-web-1 printenv APP_URL ORIGIN`, `curl -fsS https://<domain>/readyz`, Container-Laufzeit (`docker ps`) muss neu sein; TURN-Zeile im Web-Log nennt die neue Domain. Chats bleiben erhalten (feste Chat-Serverkennung, D-035). Sitzungen, **Passkeys** (an den Hostnamen gebunden) und Push-Abos müssen auf der neuen Adresse neu eingerichtet werden. Vorher Sicherung ziehen: `docker exec kinder-deutschlands-db-1 pg_dump -U kd -d kd -Fc > /root/kd-vor-domainwechsel.dump` (ebenso `-d synapse`). Alte Domain: bei Nutzern in Gebrauch → in Plesk behalten und per `vhost_nginx.conf` 301 auf die neue Domain (`if ($request_uri !~ ^/\.well-known/) { return 301 https://<neu>$request_uri; }`, `.well-known` bleibt frei für die Zertifikatserneuerung); ohne Nutzer darf sie gelöscht werden.

## Fehlersuche 502 (nginx/Plesk)
- Ursache steht in `/var/www/vhosts/system/kinder-deutschlands.de/logs/proxy_error_log`. „connect() failed (111)“ = App startet gerade neu (Ausrollen). „upstream sent too big header“ = Antwortköpfe > 4 KB (F-032: Link-Kopfzeile entfernt; der Rauchtest prüft die Größe). Alternativ in Plesk unter Apache & nginx → zusätzliche nginx-Anweisungen `proxy_buffer_size 16k;` – derzeit nicht nötig.
