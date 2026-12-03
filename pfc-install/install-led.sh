#!/bin/sh
# Installiert den LED-Dienst "pfc-led" für die Anwender-LEDs U1..U6 auf dem PFC300.
# AUF DEM PFC ausführen:   cd /root/pfc-install && sh install-led.sh
# Voraussetzung: install-gateway.sh wurde ausgeführt (Image kbus-mosquitto:arm64 und Broker laufen).
set -e
cd "$(dirname "$0")"
docker image inspect kbus-mosquitto:arm64 >/dev/null 2>&1 || { echo "ABBRUCH: Image kbus-mosquitto:arm64 fehlt (erst install-gateway.sh)"; exit 1; }
ls /sys/class/leds/ | grep -q 'pca955x:u1-green' || echo "WARNUNG: /sys/class/leds/pca955x:u1-green nicht gefunden - LED-Namen prüfen"

mkdir -p /home/pfc-led
cp led-dienst.sh /home/pfc-led/led-dienst.sh
chmod 755 /home/pfc-led/led-dienst.sh

docker rm -f pfc-led >/dev/null 2>&1 || true
docker run -d --name pfc-led --restart unless-stopped --privileged --network host \
    -v /home/pfc-led/led-dienst.sh:/led-dienst.sh:ro \
    kbus-mosquitto:arm64 sh /led-dienst.sh >/dev/null
sleep 3
docker ps --filter name=pfc-led --format '{{.Names}}: {{.Status}}'
docker logs pfc-led 2>&1 | tail -n 5
echo
echo "Test (U1 grün blinkend, nach 5 s ohne Node-RED-Lebenszeichen wieder aus):"
echo "  mosquitto_pub -t pfc/led/u1/set -m gruen:blink"
