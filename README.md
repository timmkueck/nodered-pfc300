# WAGO PFC300 mit Node-RED – ohne CODESYS

Logik und Konfiguration eines WAGO PFC300 (750-8302) laufen komplett in **Node-RED auf dem Controller**. Die E/A-Module am KBUS werden über das Open-Source-Projekt [`mqtt-kbus-gateway`](https://github.com/pfcdiederick/mqtt-kbus-gateway) angesprochen. CODESYS wird nicht gebraucht, die PLC-Runtime steht auf „None“. Im Betrieb ist kein Netzwerk nötig.

- **Logik grafisch im Node-RED-Editor:** eigene Paletten „PFC300“ (Eingang DI/AI mit Signalarten °C, Ω, V, mA; Ausgang DO/AO; LEDs U1–U6) und „Logik“ (Stromstoß, Treppenlicht, Thermostat, Grenzwert, UND/ODER/NICHT, Verzögerung).
- **Sicherer Zustand:** Ohne gültige Eingangsdaten schaltet der Zyklus alle Ausgänge ab. Fällt Node-RED aus, schaltet der Schreib-Watchdog des Gateways nach 2 s ab. Fällt das Gateway aus, schalten die Module nach 50 ms selbst ab.
- **Modulübersicht im Browser** (`/dashboard/module`): automatisch erkannte Module mit Kanälen und Live-Werten, Diagnose der Analogmodule aus dem Statusregister (z. B. Drahtbruch, fehlende Feldversorgung), Abgleich mit einer gespeicherten Referenz-Bestückung, Signalart des 750-471 umstellbar.
- **EGSE-Schnittstelle PUS-C** (ECSS-E-ST-70-41C): Baustein „EGSE PUS“ mit Kommandoliste im Editor, Verifikation, Housekeeping aus den Werten angeschlossener Blöcke, dazu eine PUS-Konsole für den Laptop. Übersicht: [`docs/pus-egse.html`](docs/pus-egse.html).
- **Persistenz:** Stromstoß-Zustände, Modul-Referenz und Notizen überstehen Neustarts.
- **Alles aus Quellen gebaut:** `./build.sh` erzeugt Container-Images, Node-Paket und Flows. Im Repository liegen keine fertigen Builds.

Getestet an einem PFC300 750-8302 mit Firmware 04.10.06(32) und bis zu 18 Modulen (digitale Ein-/Ausgänge, 750-471/-483/-497/-450/-451/-498/-564/-597), Zyklus 20 ms ohne Überläufe. Das Gateway ist um einen eigenen Patch erweitert (`pfc-install/patches/`, Signalart des 750-471 schreibbar).

> **Kein Sicherheitssystem.** Node.js ist nicht echtzeitfähig (Reaktionszeit typisch 30–250 ms). Für Licht, Lüftung, Heizungsthermostate, Prüfaufbauten und Prototypen geeignet, **nicht** für Sicherheitsfunktionen, schnelle Zähler oder Antriebe. Editor, Dashboard (Port 1880), MQTT (Port 1883) und die EGSE-Schnittstelle (Port 10025, wenn eingesetzt) haben ohne weitere Einrichtung keine Anmeldung: nur in einem abgeschotteten Netz betreiben. Kein Produkt von WAGO, ohne Gewähr.

## Aufbau

```
 PFC300 750-8302 (Linux arm64, PLC Runtime = None)
 ┌──────────────────────────────────────────────────────────────────────────┐
 │ Container "kbus-gateway" ── KBUS alle 20 ms (Echtzeit-Thread) ── Module   │
 │        │ MQTT kbus/di/<n>, kbus/do/all/set, kbus/modules, Watchdog 2 s    │
 │ Container "mosquitto" 127.0.0.1:1883                                     │
 │        │                                                                 │
 │ Container "nodered" :1880                                                │
 │   Logik-Tabs aus Bausteinen · Tab "PFC Zyklus" (100 ms, sicherer Zustand) │
 │   Tab "I/O-Adapter MQTT" · Tab "Modulübersicht" (/dashboard/module)       │
 │   optional Baustein "EGSE PUS": PUS-C über TCP :10025 ◄── Leitstelle      │
 │ Container "pfc-led": Anwender-LEDs U1–U6                                 │
 └──────────────────────────────────────────────────────────────────────────┘
```

## Übersicht in Bildern

**1. Bauen mit `./build.sh`** – aus den Quellen im Repository und zwei Internetquellen entstehen Flows, Palette und arm64-Images in `pfc-install/`.

![Build-Prozess](docs/build.svg)

**2. Installieren auf dem PFC** – drei Skripte legen vier Container an, die Daten liegen unter `/home`.

![Installation auf dem PFC](docs/installation.svg)

**3. Datenfluss im Betrieb** – grüner Pfad bis zur Hardware, rot die drei Abschaltstufen (Zyklus 500 ms, Gateway-Watchdog 2 s, Module 50 ms).

![Datenfluss im Betrieb](docs/betrieb.svg)

Alle drei Bilder mit Erläuterungen und einer Tabelle der PFC-Konfiguration: [`docs/build-und-konfiguration.html`](docs/build-und-konfiguration.html) (im Browser öffnen).

**4. EGSE-Schnittstelle PUS-C** – Leitstelle bzw. PUS-Konsole, Baustein „EGSE PUS“ und Schaltbild; ein Kommando läuft von der Annahme (1,1) bis zur Rückmeldung der Hardware (1,7).

![Aufbau der PUS-Schnittstelle](docs/pus-aufbau.svg)

![Ablauf eines Kommandos](docs/pus-ablauf.svg)

Mit Paketaufbau, Diensten, Fehlercodes und Bedienung der Konsole: [`docs/pus-egse.html`](docs/pus-egse.html) (im Browser öffnen).

## Schnellstart

Vollständige Schritt-für-Schritt-Anleitung vom PFC im Auslieferungszustand bis zur getesteten Lösung: **[ANLEITUNG.md](ANLEITUNG.md)**. Kurzfassung:

1. **PFC vorbereiten (WBM):** Passwörter setzen, Uhrzeit/NTP, Docker aktivieren, PLC Runtime auf **None** (Anleitung 5).
2. **Bauen** auf einem Linux-Rechner mit Docker/buildx, git, curl, python3 (Anleitung 6):

   ```bash
   ./build.sh
   ```

3. **Auf den PFC kopieren und installieren** (Anleitung 7, 9, 10, 11.2):

   ```bash
   scp -r pfc-install root@PFC_IP:/root/
   ```

   ```bash
   ssh root@PFC_IP "cd /root/pfc-install && WATCHDOG=2 sh install-gateway.sh && sh install-nodered.sh && sh install-led.sh"
   ```

4. Editor `http://PFC_IP:1880`, Modulübersicht `http://PFC_IP:1880/dashboard/module`.

Für die Installation braucht der PFC Internet (Docker Hub, npm), im Betrieb nicht.

## Repository

| Pfad | Inhalt |
|---|---|
| [`ANLEITUNG.md`](ANLEITUNG.md) | Anleitung: Hardware, Netzwerk, WBM, Bauen, Installation, KBUS-Module einlesen, Logik erstellen, EGSE-Schnittstelle, Tests, Sicherung, Grenzen, Fehlersuche |
| [`build.sh`](build.sh) | baut Flows, Palette und Images nach `pfc-install/` |
| [`pfc-install/`](pfc-install/) | Build-Skript der Images, Installationsskripte für den PFC, Gateway-Patch (`patches/`) |
| [`node-red-pfc-logik/`](node-red-pfc-logik/) | Node-RED-Paket mit den Bausteinen (PFC300, Logik, EGSE PUS) |
| [`flow-src/`](flow-src/) | Quellen der Flows (Function-Nodes, Dashboard-Seite) und `build_flows.py` |
| [`examples/`](examples/) | Beispiel-Flows zum Import, nicht zwingend nötig: grafische Logik (`logik-beispiel.json`) und EGSE PUS (`egse-beispiel.json`, erzeugt mit `make_egse_beispiel.py`) |
| [`tools/pus-konsole/`](tools/pus-konsole/) | PUS-Konsole: kleine Test-Leitstelle im Browser zum Senden von PUS-Telekommandos (Python 3) |
| [`docs/`](docs/) | Übersichten als HTML-Seiten und SVG-Bilder: Build, Installation, Betrieb (`build-und-konfiguration.html`) und PUS-Schnittstelle (`pus-egse.html`) |
| [`settings-ergaenzung.js`](settings-ergaenzung.js) | Kontextspeicher-Einstellung für `settings.js` (trägt `install-nodered.sh` automatisch ein) |

## Warum dieser Weg

Für den PFC300 gibt es (Stand 12/2026) keinen offiziellen WAGO-Container und kein offizielles Node-RED-Paket mit KBUS-Zugriff ohne CODESYS. Geprüfte Möglichkeiten:

| Weg | Ergebnis |
|---|---|
| **`mqtt-kbus-gateway`** (MIT) | **gewählt.** Natives C-Programm auf Basis von WAGOs ADI/DAL-Beispiel, lädt die Bibliotheken der installierten Firmware (`libdal`, `libpackbus`), läuft arm64, hat einen Schreib-Watchdog. Auf FW 32 mit bis zu 18 Modulen bestätigt. Keine fertigen Binärdateien, daher eigener Build (`build-images.sh`, nur zwei Header-Pakete aus dem WAGO-SDK, kein vollständiger SDK-Build). |
| `wagoautomation/pfc-modbus-server` | **verworfen.** 32-Bit-Image (armv7) mit PFC200-Bibliotheken von 2022; auf dem PFC300 Segmentation fault. |
| `pfc-kbus-api` + `@wago/node-red-io-api` | nicht verfolgt: ebenfalls 32 Bit mit PFC200-Bibliotheken. |
| `kbusmodbusslave` aus [`WAGO/pfc-howtos`](https://github.com/WAGO/pfc-howtos/tree/main/HowTo_AddKbusModbusSlave) | Ausweichweg (Modbus wie Koppler 750-352, mit Watchdog). Braucht einen vollständigen PTXdist-Build des SDK, 64-Bit-Tauglichkeit unbelegt. Der Flow enthält dafür bereits einen Modbus-Adapter. |
| CODESYS nur als I/O-Treiber, Logik in Node-RED | Ausweichweg bei Echtzeit- oder Modulgrenzen. |
| Externer Koppler 750-362 per Modbus TCP | Ausweichweg ohne eigene Builds, zusätzliche Hardware. |

Vergleich mit CODESYS: CODESYS bietet deterministische Tasks, offiziellen Support und Retain-Variablen. Dieser Weg bietet Änderungen per Deploy in Sekunden, Bedienung nur mit dem Browser und Open-Source-Werkzeuge, dafür ohne Echtzeit und mit Abhängigkeit von einem Community-Projekt. Wann ein Umstieg sinnvoll ist: [ANLEITUNG.md, Abschnitt 14](ANLEITUNG.md#14-grenzen-und-weiterweg).

## Fremde Komponenten

Nicht im Repository enthalten, werden beim Bauen bzw. Installieren geladen:

| Komponente | Quelle | Lizenz |
|---|---|---|
| mqtt-kbus-gateway 3.5.1 (Commit `3553939`, beim Bauen ergänzt um `pfc-install/patches/`), Mosquitto-Konfiguration | <https://github.com/pfcdiederick/mqtt-kbus-gateway> | MIT |
| Eclipse Mosquitto 2.0.20 (Basis-Image des Brokers) | <https://hub.docker.com/_/eclipse-mosquitto> | EPL-2.0 / EDL-1.0 |
| WAGO-Header `dal_1.0.1`, `libdbuskbuscommon_1.0.0.0` (SDK-Tag `FW30-V04.08.09`) | <https://github.com/WAGO/pfc300-firmware-sdk> | siehe WAGO-SDK |
| Node-RED 4.1.18 (`nodered/node-red:4.1.18-22`) | <https://hub.docker.com/r/nodered/node-red> | Apache-2.0 |
| FlowFuse Dashboard 1.38.0 | <https://www.npmjs.com/package/@flowfuse/node-red-dashboard> | Apache-2.0 |

WAGO, PFC und CODESYS sind Marken ihrer jeweiligen Inhaber.
