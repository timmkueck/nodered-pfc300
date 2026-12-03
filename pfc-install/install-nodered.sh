#!/bin/sh
# Installiert Node-RED mit Dashboard, den Logikbausteinen (node-red-pfc-logik) und dem Flow
# (MQTT-Variante, 4 DI / 4 DO) auf dem PFC300. Auch für Updates: erneut ausführen.
# AUF DEM PFC ausführen:   cd /root/pfc-install && sh install-nodered.sh
# Voraussetzungen: kbus-gateway + mosquitto laufen (install-gateway.sh), Uhrzeit stimmt, Internet.
set -e
cd "$(dirname "$0")"
D=/home/nodered/data
IMG=nodered/node-red:4.1.18-22

if [ "$(date +%Y)" -lt 2026 ]; then
    echo "ABBRUCH: Uhrzeit falsch ($(date)). Erst stellen: date -s \"JJJJ-MM-TT hh:mm:ss\"" >&2
    exit 1
fi

echo ">>> Datenordner $D"
mkdir -p "$D"
if [ -f "$D/flows.json" ]; then
    cp "$D/flows.json" "$D/flows.json.bak-$(date +%Y%m%d-%H%M%S)"
    echo "vorhandene flows.json gesichert"
fi
cp flows.json "$D/flows.json"
chown -R 1000:1000 "$D"

echo ">>> Image laden (ca. 400 MB)"
docker pull "$IMG"

echo ">>> Container starten"
docker rm -f nodered >/dev/null 2>&1 || true
docker run -d --name nodered --restart unless-stopped --network host \
    -e TZ=Europe/Berlin -v "$D":/data "$IMG" >/dev/null

echo ">>> warten, bis Node-RED settings.js angelegt hat"
i=0
while [ ! -f "$D/settings.js" ] && [ $i -lt 180 ]; do sleep 3; i=$((i + 3)); done
[ -f "$D/settings.js" ] || { echo "ABBRUCH: keine settings.js nach 180 s"; docker logs nodered | tail -n 30; exit 1; }

echo ">>> Dashboard und Logikbausteine (Palette PFC300) installieren"
cp node-red-pfc-logik-*.tgz "$D/"
chown 1000:1000 "$D"/node-red-pfc-logik-*.tgz
PKG=$(ls node-red-pfc-logik-*.tgz | tail -n 1)
docker exec nodered npm install --no-audit --no-fund --prefix /data @flowfuse/node-red-dashboard@1.38.0 "/data/$PKG"

echo ">>> persistenten Kontext einschalten (settings.js)"
if ! grep -q '^    contextStorage: {' "$D/settings.js"; then
    sed -i 's|^    //contextStorage: {|    contextStorage: { default: { module: "memory" }, persist: { module: "localfilesystem", config: { flushInterval: 5 } } }, //contextStorage: {|' "$D/settings.js"
fi
grep -n 'contextStorage: {' "$D/settings.js" | head -n 1

echo ">>> Neustart"
docker restart nodered >/dev/null
i=0
until docker logs nodered 2>&1 | tail -n 40 | grep -q 'Started flows'; do
    sleep 3; i=$((i + 3))
    [ $i -lt 180 ] || { echo "WARNUNG: 'Started flows' nicht gesehen"; break; }
done
docker logs nodered 2>&1 | grep -iE 'context store|Dashboard|Started flows|error|missing|warn' | tail -n 15
echo
IP=$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src"){print $(i+1); exit}}')
[ -n "$IP" ] || IP="<IP-des-PFC>"
echo ">>> fertig: Editor     http://$IP:1880"
echo "            Dashboard  http://$IP:1880/dashboard/pfc"
