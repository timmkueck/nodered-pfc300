#!/usr/bin/env bash
# Baut alles, was auf den PFC300 kommt, aus den Quellen in diesem Repository.
# Ergebnis liegt danach in pfc-install/ (ist in .gitignore, wird nicht eingecheckt).
#
#   ./build.sh                  alles: flows, palette, images
#   ./build.sh flows palette    nur Flows und Palette (schnell, ohne Gateway-Build)
#
#   flows    flow-src/  ->  pfc-install/flows.json (PFC, MQTT) und flows-modbus.json (Gesamtfassung mit Modbus-Adapter)
#                         sowie examples/logik-beispiel.json (Beispiel-Tab zum Import)
#            braucht: python3
#   palette  node-red-pfc-logik/  ->  pfc-install/node-red-pfc-logik-<version>.tgz
#            braucht: Docker (node:22-alpine) oder ein lokales npm
#   images   pfc-install/build-images.sh  ->  kbus-gateway-<version>-arm64.tar.gz, kbus-mosquitto-arm64.tar.gz, SHA256SUMS
#            braucht: Docker mit buildx, git, curl, Internet (GitHub)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="$ROOT/pfc-install"
STEPS=("$@"); [[ ${#STEPS[@]} -eq 0 ]] && STEPS=(flows palette images)

for s in "${STEPS[@]}"; do
    case "$s" in
    flows)
        echo ">>> Flows"
        python3 "$ROOT/flow-src/build_flows.py" "$OUT/flows-modbus.json" "$OUT/flows.json"
        ;;
    palette)
        echo ">>> Palette node-red-pfc-logik"
        rm -f "$OUT"/node-red-pfc-logik-*.tgz
        if command -v npm >/dev/null 2>&1; then
            (cd "$ROOT/node-red-pfc-logik" && npm pack --silent --pack-destination "$OUT")
        else
            docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp \
                -v "$ROOT/node-red-pfc-logik:/w:ro" -v "$OUT:/out" -w /w \
                node:22-alpine npm pack --silent --pack-destination /out
        fi
        ls "$OUT"/node-red-pfc-logik-*.tgz
        ;;
    images)
        echo ">>> Images (Gateway + Broker, linux/arm64)"
        bash "$OUT/build-images.sh"
        ;;
    *)
        echo "unbekannter Schritt: $s (erlaubt: flows palette images)" >&2; exit 1
        ;;
    esac
done
echo ">>> fertig: $OUT"
