#!/usr/bin/env bash
# Kinder Deutschlands – Wiederherstellung aus der zweiten Sicherung (D-100, Verwaltung → Sicherung).
# Auf dem (neuen) Server als root. Der Stack muss in Portainer angelegt sein, mit demselben APP_SECRET wie vorher
# (DEPLOYMENT.md, Schritt 4). Holt den neuesten Satz vom Speicher-Anbieter, entschlüsselt ihn und spielt ihn über
# umzug.sh ein. ACHTUNG: ersetzt alle Daten im Stack.
#   bash wiederherstellen.sh            fragt Zugang und Sicherungspasswort ab
# Ohne Rückfragen (für Tests): KD_HOST KD_PORT KD_USER KD_PASS KD_PFAD KD_CRYPT und KD_JA=1 setzen.
set -euo pipefail
STACK="${KD_STACK:-kinder-deutschlands}"
OUTDIR="${KD_UMZUG_DIR:-/root}"
NET="${KD_NETZ:-bridge}"
HERE=$(cd "$(dirname "$0")" && pwd)
die() { echo "✖ $*" >&2; exit 1; }
ask() { local v; [ -n "${!1:-}" ] && return; read -r ${4:-} -p "$2${3:+ [$3]}: " v; [ -n "${4:-}" ] && echo; printf -v "$1" '%s' "${v:-${3:-}}"; [ -n "${!1}" ] || die "$2 fehlt."; }

[ -f "$HERE/umzug.sh" ] || die "umzug.sh muss im selben Ordner liegen."
docker inspect "${STACK}-web-1" >/dev/null 2>&1 || die "Stack „$STACK“ läuft nicht. Erst in Portainer anlegen (DEPLOYMENT.md, Schritt 4)."
IMG=$(docker inspect --format '{{.Config.Image}}' "${STACK}-web-1")
ask KD_HOST "Server des Speichers"
ask KD_PORT "Port" 22
ask KD_USER "Benutzername"
ask KD_PASS "Passwort des Speichers" "" -s
ask KD_PFAD "Ordner" kinder-deutschlands
ask KD_CRYPT "Sicherungspasswort" "" -s

dir=$(mktemp -d "$OUTDIR/kd-sicherung-XXXX"); chmod 700 "$dir"
trap 'rm -rf "$dir"' EXIT
mkdir "$dir/satz"
echo "→ Neueste Sicherung holen und entschlüsseln"
export KD_HOST KD_PORT KD_USER KD_PASS KD_PFAD KD_CRYPT
docker run --rm -i --network "$NET" -u 0 -e KD_HOST -e KD_PORT -e KD_USER -e KD_PASS -e KD_PFAD -e KD_CRYPT -v "$dir/satz:/satz" --entrypoint sh "$IMG" -s <<'EOF' || die "Holen fehlgeschlagen. Zugang und Sicherungspasswort prüfen."
set -eu
ssh-keyscan -T 10 -p "$KD_PORT" "$KD_HOST" 2>/dev/null | grep -v '^#' > /tmp/known
[ -s /tmp/known ] || { echo "Speicher-Server nicht erreichbar"; exit 1; }
echo "  Fingerabdruck des Speicher-Servers (mit den Angaben des Anbieters vergleichen):"
ssh-keygen -lf /tmp/known | sed 's/^/  /'
export RCLONE_CONFIG=/tmp/leer.conf RCLONE_CONFIG_ZIEL_TYPE=sftp RCLONE_CONFIG_ZIEL_HOST="$KD_HOST" RCLONE_CONFIG_ZIEL_PORT="$KD_PORT" RCLONE_CONFIG_ZIEL_USER="$KD_USER" \
	RCLONE_CONFIG_ZIEL_PASS="$(printf %s "$KD_PASS" | rclone obscure -)" RCLONE_CONFIG_ZIEL_KNOWN_HOSTS_FILE=/tmp/known RCLONE_CONFIG_ZIEL_SHELL_TYPE=none \
	RCLONE_CONFIG_KRYPT_TYPE=crypt RCLONE_CONFIG_KRYPT_REMOTE="ziel:$KD_PFAD" RCLONE_CONFIG_KRYPT_PASSWORD="$(printf %s "$KD_CRYPT" | rclone obscure -)" \
	RCLONE_CONFIG_KRYPT_FILENAME_ENCRYPTION=off RCLONE_CONFIG_KRYPT_DIRECTORY_NAME_ENCRYPTION=false
rclone lsf krypt: --files-only > /tmp/liste
get() { # Muster, Zielname
	f=$(grep -E "^$1\$" /tmp/liste | sort | tail -1) || true
	[ -n "$f" ] || return 0
	echo "  $f"; rclone copyto "krypt:$f" "/satz/$2"
}
T='[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}'
get "daily-$T\.dump" kd.dump
get "chat-$T\.dump" synapse.dump
get "media-$T\.tar\.gz" media.tar.gz
grep -qx deletions.log /tmp/liste && rclone copyto krypt:deletions.log /satz/deletions.log
get "chatmedien-$T\.tar\.gz" synapse-data.tar.gz
[ -s /satz/kd.dump ] || { echo "Keine Datenbank-Sicherung gefunden"; exit 1; }
EOF
# Fehlt eine Art (noch keine Bilder), bleibt der zugehörige Speicher leer
for v in media synapse-data; do [ -f "$dir/satz/$v.tar.gz" ] || tar czf "$dir/satz/$v.tar.gz" -T /dev/null; done
: > "$dir/satz/stack.env"
if [ "${KD_JA:-}" != 1 ]; then
	read -r -p "Alle Daten im Stack „$STACK“ durch diese Sicherung ersetzen? Zum Bestätigen „ja“ eingeben: " ok
	[ "$ok" = ja ] || die "Abgebrochen, nichts verändert."
fi
if [ -f "$dir/satz/deletions.log" ]; then
	# Löschliste ergänzen: Die App löscht beim Start alle dort genannten Konten erneut
	docker run --rm -i -u 0 -v "${STACK}_backups:/b" --entrypoint sh "$IMG" -c 'cat >> /b/deletions.log && chown node:node /b/deletions.log' < "$dir/satz/deletions.log"
	rm "$dir/satz/deletions.log"
fi
tar cf "$dir/satz.tar" -C "$dir/satz" .
KD_STACK="$STACK" KD_UMZUG_DIR="$OUTDIR" bash "$HERE/umzug.sh" import "$dir/satz.tar"
echo "✔ Wiederhergestellt."
