#!/usr/bin/env bash
# Installs engender's GoatCounter on the shared VPS, as root:
#   STATS_EMAIL=<dashboard login> bash deploy/install-stats.sh
# It reuses the binary Bór czuwa's install-stats.sh put in /opt/goatcounter, so run that first.
# It creates the engender-stats account and database, installs the unit on 127.0.0.1:8082 and
# creates the one site the count proxy's Host selects. Running it again changes nothing but the
# unit and the site settings.
set -euo pipefail

gc=/opt/goatcounter/goatcounter
db=sqlite+/var/lib/engender-stats/db.sqlite3
here=$(cd "$(dirname "$0")" && pwd)

[[ -x $gc ]] || { echo "$gc is missing: install Bór czuwa's counter first" >&2; exit 1; }
id engender-stats >/dev/null 2>&1 || useradd --system --home-dir /var/lib/engender-stats --shell /usr/sbin/nologin engender-stats
install -d -o engender-stats -g engender-stats -m 0700 /var/lib/engender-stats
install -m 0644 "$here/engender-stats.service" /etc/systemd/system/engender-stats.service
systemctl daemon-reload
if [[ ! -f /var/lib/engender-stats/db.sqlite3 ]]; then
  # GoatCounter asks for the dashboard password; it lives only in the database.
  runuser -u engender-stats -- "$gc" db create site -createdb -db "$db" \
    -vhost stats.engender.local -user.email "${STATS_EMAIL:?set STATS_EMAIL to the dashboard login}"
fi
# collect=1 is CollectNothing; zero would restore the defaults. Totals are kept indefinitely,
# as PRIVACY.md says.
runuser -u engender-stats -- "$gc" db query -db "$db" -format exec \
  "update sites set settings = json_set(settings, '\$.collect', 1, '\$.public', 'private', '\$.data_retention', 0)"
systemctl enable --now engender-stats.service
systemctl restart engender-stats.service

listening=
for _ in $(seq 1 15); do
  if ss -ltnH 'sport = :8082' | grep -q '^LISTEN .* 127\.0\.0\.1:8082 '; then listening=yes; break; fi
  sleep 1
done
[[ -n $listening ]] || { echo "nothing listens on 127.0.0.1:8082" >&2; exit 1; }
if ss -ltnH 'sport = :8082' | grep -v '^LISTEN .* 127\.0\.0\.1:8082 ' | grep -q .; then echo "port 8082 is not loopback only" >&2; exit 1; fi
echo "engender-stats is running on 127.0.0.1:8082 only"
