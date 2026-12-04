#!/bin/sh
# Installiert Mosquitto und kbus-gateway (pfcdiederick/mqtt-kbus-gateway) als Container
# auf dem PFC300. Entspricht den Schritten 2 und 3 von tools/deploy-docker.sh, aber ohne
# SSH-Schlüssel: die Dateien werden per scp kopiert und dieses Skript AUF DEM PFC gestartet.
#
#   cd /root/pfc-install && sh install-gateway.sh            # ohne Schreib-Watchdog (Handtest)
#   WATCHDOG=2 sh install-gateway.sh                         # mit Watchdog 2 s (Betrieb mit Node-RED)
#   WATCHDOG=2 REG_WRITE=1 sh install-gateway.sh             # zusätzlich Signalart 750-471 schreibbar
#
# Voraussetzung: WBM -> PLC Runtime = None (nur EIN Programm darf den KBUS besitzen).
set -e
cd "$(dirname "$0")"
VERSION=3.5.1-reg1
WATCHDOG=${WATCHDOG:-0}
REG_WRITE=${REG_WRITE:-0}     # 1 = Einstellungen per kbus/module/<pos>/reg/set schreiben (nur 750-471 Signalart)

# nur der Prozessname selbst zählt: pp_codesys3 (Parameter-Dienst des WBM) läuft auch bei Runtime = None
if ps -e -o comm= 2>/dev/null | grep -qxE 'codesys3|plclinux_rt'; then
    echo "ABBRUCH: CODESYS-Runtime laeuft noch. Im WBM PLC Runtime = None setzen und neu starten." >&2
    exit 1
fi

docker rm -f pfc-modbus-server >/dev/null 2>&1 || true      # Reste des Tests mit Weg B

echo ">>> Images laden"
docker load < kbus-mosquitto-arm64.tar.gz
docker load < kbus-gateway-$VERSION-arm64.tar.gz

echo ">>> Broker starten (Port 1883, ohne Login)"
mkdir -p /home/mosquitto/data
chown -R 1883:1883 /home/mosquitto/data 2>/dev/null || true
docker rm -f mosquitto >/dev/null 2>&1 || true
docker run -d --name mosquitto --restart unless-stopped --network host \
    -v /home/mosquitto/data:/mosquitto/data -v /etc/localtime:/etc/localtime:ro \
    kbus-mosquitto:arm64 >/dev/null

echo ">>> kbus-gateway starten (Schreib-Watchdog: ${WATCHDOG} s, 0 = aus; Register schreiben: ${REG_WRITE})"
docker rm -f kbus-gateway >/dev/null 2>&1 || true
mkdir -p /home/kbus-gateway
OPT=""
for f in /etc/config-tools/get_typelabel_value:ro /dev/eeprom: /dev/ttyKbus: /dev/serial: /dev/log: /etc/localtime:ro; do
    p=${f%%:*}; ro=${f#*:}; [ -n "$ro" ] && ro=":$ro"
    if [ -e "$p" ]; then OPT="$OPT -v $p:$p$ro"; else echo "Hinweis: $p fehlt, nicht eingebunden"; fi
done
# shellcheck disable=SC2086
docker run -d --name kbus-gateway --restart unless-stopped \
    --privileged --network host \
    -v /usr/lib:/host/usr/lib:ro \
    -v /var/run/dbus:/var/run/dbus \
    -v /etc/specific:/etc/specific:ro \
    -v /home/kbus-gateway:/home/kbus-gateway \
    $OPT -e LOG_TARGET=stderr -e KBUS_SIMULATION=0 -e MQTT_WATCHDOG_S=$WATCHDOG -e MQTT_REG_WRITE=$REG_WRITE \
    kbus-gateway:$VERSION-arm64 >/dev/null

sleep 6
echo ">>> Status"
docker ps -a --filter name=kbus-gateway --filter name=mosquitto --format '{{.Names}}: {{.Status}}'
echo ">>> Log kbus-gateway"
docker logs kbus-gateway 2>&1 | tail -n 30
echo ">>> Topics (5 s)"
timeout 5 mosquitto_sub -h 127.0.0.1 -t 'kbus/#' -v 2>/dev/null | head -n 40 || true
