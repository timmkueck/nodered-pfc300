#!/usr/bin/env bash
# Baut auf dem Arbeitsrechner (Linux, Docker mit buildx) die beiden Container-Images für den PFC300:
#   kbus-gateway-3.5.1-reg1-arm64.tar.gz (pfcdiederick/mqtt-kbus-gateway + patches/, KBUS <-> MQTT)
#   kbus-mosquitto-arm64.tar.gz       (MQTT-Broker mit eingebauter Konfiguration)
# und legt sie in diesem Ordner ab (plus SHA256SUMS).
#
#   bash build-images.sh
#
# Es wird KEIN vollständiges WAGO-SDK gebraucht: nur zwei Header-Pakete aus dem
# pfc300-firmware-sdk (FW30). Gebaut wird mit einem Debian-Cross-Compiler im Container,
# ohne QEMU. Getestet am 2026-12-02 auf Debian 13 (amd64), Docker 26, buildx 0.13.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:-$HERE/../build}"
GW_REPO=https://github.com/pfcdiederick/mqtt-kbus-gateway.git
GW_COMMIT=3553939                       # = v3.5.1 (2026-11-30), so getestet
SDK_TAG=FW30-V04.08.09                  # neuestes öffentliches PFC300-SDK
SDK_RAW=https://raw.githubusercontent.com/WAGO/pfc300-firmware-sdk/$SDK_TAG/ptxproj/configs/wago-pfc300/packages
PKGS="dal_1.0.1_arm64.tgz libdbuskbuscommon_1.0.0.0_arm64.tgz"

mkdir -p "$WORK"
echo ">>> 1/4 Gateway-Quellcode ($GW_COMMIT)"
if [[ ! -d "$WORK/mqtt-kbus-gateway/.git" ]]; then
    git clone "$GW_REPO" "$WORK/mqtt-kbus-gateway"
fi
git -C "$WORK/mqtt-kbus-gateway" fetch --quiet origin
git -C "$WORK/mqtt-kbus-gateway" checkout --quiet --force "$GW_COMMIT"   # verwirft alte Patches
# Eigene Erweiterungen (patches/*.patch), z. B. gesichertes Schreiben der 750-471-Signalart
for p in "$HERE"/patches/*.patch; do
    [[ -e "$p" ]] || continue
    git -C "$WORK/mqtt-kbus-gateway" apply "$p"
    echo "    Patch $(basename "$p")"
done
VERSION=$(tr -d ' \n' < "$WORK/mqtt-kbus-gateway/VERSION")
echo "    Version $VERSION"

echo ">>> 2/4 WAGO-Header-Pakete ($SDK_TAG)"
mkdir -p "$WORK/sdk-packages"
for p in $PKGS; do
    [[ -s "$WORK/sdk-packages/$p" ]] || curl -fsSL -o "$WORK/sdk-packages/$p" "$SDK_RAW/$p"
    echo "    $p"
done
(cd "$WORK/mqtt-kbus-gateway" && tools/import-sdk-packages.sh "$WORK/sdk-packages" >/dev/null)

echo ">>> 3/4 Images bauen (linux/arm64)"
cd "$WORK/mqtt-kbus-gateway"
docker buildx build --platform linux/arm64 -f docker/gateway/Dockerfile \
    -t "kbus-gateway:$VERSION-arm64" --load . > "$WORK/gateway-build.log" 2>&1 \
    || { tail -n 30 "$WORK/gateway-build.log"; exit 1; }
# Prüfen, dass mit echtem KBUS-Zugriff (ADI/DAL) und nicht nur als Simulation gebaut wurde
cid=$(docker create --platform linux/arm64 "kbus-gateway:$VERSION-arm64")
docker cp "$cid:/usr/local/bin/kbus-gateway" "$WORK/kbus-gateway.bin" >/dev/null; docker rm "$cid" >/dev/null
grep -q libpackbus_Push "$WORK/kbus-gateway.bin" || { echo "FEHLER: ohne KBUS-Zugriff gebaut (Header fehlen?)"; exit 1; }
echo "    kbus-gateway mit KBUS-Zugriff (ADI/DAL) gebaut"
docker buildx build --platform linux/arm64 -t kbus-mosquitto:arm64 --load docker/mosquitto >/dev/null 2>&1
docker image inspect kbus-mosquitto:arm64 >/dev/null

echo ">>> 4/4 Archive nach $HERE"
docker save "kbus-gateway:$VERSION-arm64" | gzip > "$HERE/kbus-gateway-$VERSION-arm64.tar.gz"
docker save kbus-mosquitto:arm64 | gzip > "$HERE/kbus-mosquitto-arm64.tar.gz"
(cd "$HERE" && sha256sum kbus-*.tar.gz > SHA256SUMS && cat SHA256SUMS)
echo ">>> fertig. Weiter mit Abschnitt 7 der ANLEITUNG (Ordner pfc-install auf den PFC kopieren)."
