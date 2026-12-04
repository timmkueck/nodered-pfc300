# PFC300 mit Node-RED ohne CODESYS: vom neuen Gerät bis zur fertigen Lösung

Stand: 2026-12-04 · vollständig durchlaufen an einem PFC300 750-8302 mit Firmware 04.10.06(32)

> **Ansatz:** Logik und Konfiguration laufen komplett in **Node-RED auf dem PFC**, ohne CODESYS. Was zu tun ist, wenn die Lösung an ihre Grenzen stößt, steht in [Abschnitt 14](#14-grenzen-und-weiterweg).

Diese Anleitung führt Schritt für Schritt von einem **neuen PFC300 im Auslieferungszustand** bis zur fertigen, getesteten und gesicherten Lösung. Alles, was auf den PFC kommt, wird vorher auf einem Linux-Rechner mit Docker aus den Quellen dieses Repositorys gebaut (Abschnitt 6). Überblick und Hintergrund: [README.md](README.md).

## 0. Gesamtablauf (Checkliste)

Von oben nach unten abarbeiten:

| # | Schritt | Wo | Abschnitt | erledigt |
|---|---|---|---|---|
| 1 | Arbeitsrechner: Werkzeuge, Repository | Rechner | [2.2](#22-arbeitsrechner) | ☐ |
| 2 | PFC: Module stecken, Endmodul 750-600, Versorgung | Hardware | [3](#3-hardware-aufbauen) | ☐ |
| 3 | PFC ins Netzwerk, IP finden, WBM und SSH erreichbar | Rechner | [4](#4-netzwerk-und-erster-zugang) | ☐ |
| 4 | WBM: Passwörter, Firmware prüfen, NTP, Docker an, Runtime None | WBM/PFC | [5](#5-pfc-im-wbm-grundeinrichten) | ☐ |
| 5 | Bauen: Images, Palette, Flows | Rechner | [6](#6-bauen) | ☐ |
| 6 | Gateway und Broker installieren, Zykluszeit festlegen, DO von Hand testen | PFC | [7](#7-kbus-gateway-und-broker-installieren) | ☐ |
| 7 | Hardware einlesen und Kanalzahlen festhalten | PFC | [8](#8-hardware-am-kbus-einlesen) | ☐ |
| 8 | Node-RED installieren (Kanalzahlen im Flow vorher anpassen) | Rechner/PFC | [9](#9-node-red-installieren) | ☐ |
| 9 | Schreib-Watchdog einschalten | PFC | [10](#10-schreib-watchdog-einschalten) | ☐ |
| 10 | Logik im Editor aus Bausteinen bauen | Browser | [11](#11-logik-erstellen) | ☐ |
| 11 | Abnahmetests: Funktion, Watchdog, Neustart | Rechner/PFC | [12](#12-abnahmetests) | ☐ |
| 12 | Sicherung anlegen | Rechner | [13](#13-sicherung-wiederherstellung-betrieb) | ☐ |
| – | optional: EGSE-Schnittstelle PUS-C, Beispiel und PUS-Konsole | Browser/Rechner | [11.5](#115-egse-schnittstelle-pus-c-baustein-egse-pus) | ☐ |

Zeitbedarf: etwa 1–2 Stunden, davon das meiste Warten auf Builds und Downloads.

## Inhalt

0. [Gesamtablauf (Checkliste)](#0-gesamtablauf-checkliste)
1. [Ergebnis und Aufbau](#1-ergebnis-und-aufbau)
2. [Was man braucht](#2-was-man-braucht)
3. [Hardware aufbauen](#3-hardware-aufbauen)
4. [Netzwerk und erster Zugang](#4-netzwerk-und-erster-zugang)
5. [PFC im WBM grundeinrichten](#5-pfc-im-wbm-grundeinrichten)
6. [Bauen](#6-bauen)
7. [KBUS-Gateway und Broker installieren](#7-kbus-gateway-und-broker-installieren)
8. [Hardware am KBUS einlesen](#8-hardware-am-kbus-einlesen)
9. [Node-RED installieren](#9-node-red-installieren)
10. [Schreib-Watchdog einschalten](#10-schreib-watchdog-einschalten)
11. [Logik erstellen](#11-logik-erstellen)
12. [Abnahmetests](#12-abnahmetests)
13. [Sicherung, Wiederherstellung, Betrieb](#13-sicherung-wiederherstellung-betrieb)
14. [Grenzen und Weiterweg](#14-grenzen-und-weiterweg)
15. [Fehlersuche](#15-fehlersuche)
16. [Referenz](#16-referenz)

Konventionen:
- `PFC_IP` steht für die IP-Adresse des PFC.
- Blöcke mit **(Rechner)** laufen im Terminal des Arbeitsrechners im Wurzelordner dieses Repositorys, Blöcke mit **(PFC)** per SSH auf dem PFC als `root`.

---

## 1. Ergebnis und Aufbau

```
 PFC300 750-8302 (Linux arm64, Firmware 32, PLC Runtime = None)
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ Container "kbus-gateway"  ── KBUS alle 20 ms (Echtzeit-Thread) ── E/A-Module  │
 │        │ MQTT  kbus/di/<n>, kbus/do/all/set, kbus/status, Schreib-Watchdog 2 s │
 │ Container "mosquitto"  127.0.0.1:1883                                         │
 │        │                                                                      │
 │ Container "nodered"  :1880                                                    │
 │   Logik-Tabs: Bausteine (Paletten PFC300, Logik, EGSE), im Editor verdrahtet  │
 │   Tab "PFC Zyklus": Ausgänge sammeln, sicherer Zustand, Takt 100 ms           │
 │   Tab "I/O-Adapter MQTT": Eingänge lesen, Ausgänge/LEDs schreiben             │
 │   Tab "Modulübersicht": Dashboard /dashboard/module                           │
 │   optional Baustein "EGSE PUS": PUS-C über TCP :10025 (Abschnitt 11.5)        │
 │   Kontextspeicher "persist" → /home/nodered/data/context (Datei)              │
 │ Container "pfc-led": Anwender-LEDs U1–U6                                      │
 └──────────────────────────────────────────────────────────────────────────────┘
        ▲ Editor http://PFC_IP:1880 · Dashboard http://PFC_IP:1880/dashboard/module
```

| Komponente | Version | Herkunft |
|---|---|---|
| Firmware PFC300 | 04.10.06(32) | WAGO (vorinstalliert) |
| kbus-gateway | 3.5.1 (Commit `3553939`) plus Patch `pfc-install/patches/` (3.5.1-reg1) | <https://github.com/pfcdiederick/mqtt-kbus-gateway> (MIT), selbst gebaut |
| WAGO-Header für den Build | `dal_1.0.1`, `libdbuskbuscommon_1.0.0.0` aus SDK `FW30-V04.08.09` | <https://github.com/WAGO/pfc300-firmware-sdk> |
| Mosquitto | 2.0.20 (Image `kbus-mosquitto:arm64`) | Eclipse, Konfiguration aus dem Gateway-Projekt |
| Node-RED | 4.1.18, Node.js 22 (`nodered/node-red:4.1.18-22`) | Docker Hub, offiziell |
| Dashboard | `@flowfuse/node-red-dashboard` 1.38.0 | npm |

Alle drei Container laufen mit `--restart unless-stopped` und starten nach Stromausfall oder Neustart von selbst. Die Logik braucht im Betrieb **kein Netzwerk**.

Aufbau des Repositorys:

| Pfad | Zweck |
|---|---|
| `build.sh` | baut alles, was auf den PFC kommt, nach `pfc-install/` (Abschnitt 6) |
| `pfc-install/build-images.sh` | baut die beiden Container-Images (wird von `build.sh` aufgerufen) |
| `pfc-install/install-gateway.sh` | installiert Broker und Gateway auf dem PFC (Abschnitt 7) |
| `pfc-install/install-nodered.sh` | installiert Node-RED, Dashboard, Logikbausteine, persistenten Kontext und den Flow (Abschnitt 9) |
| `pfc-install/led-dienst.sh`, `install-led.sh` | LED-Dienst für die Anwender-LEDs U1–U6 (Abschnitt 11.2) |
| `pfc-install/patches/` | eigene Erweiterung des Gateways (Signalart 750-471 schreibbar, Abschnitt 8.5.1), wird beim Bauen eingespielt |
| `node-red-pfc-logik/` | Quellcode der Bausteine (Paletten „PFC300“, „Logik“ und „EGSE“, Abschnitte 11.1 und 11.5) |
| `flow-src/` | Quellen der Flows (Function-Nodes, Dashboard-Template) und `build_flows.py` |
| `settings-ergaenzung.js` | Ergänzung für `settings.js` (persistenter Kontext), wird von `install-nodered.sh` automatisch eingetragen |
| `examples/` | Beispiel-Flows zum Import, nicht zwingend nötig: `logik-beispiel.json` (grafische Logik, 11.1, von `build_flows.py` erzeugt) und `egse-beispiel.json` (Baustein EGSE PUS, 11.5) |
| `tools/pus-konsole/` | PUS-Konsole: Test-Leitstelle im Browser (11.5) |
| `docs/` | Übersichten mit Grafiken: Build und Konfiguration, PUS-Schnittstelle |

Von `build.sh` erzeugt (nicht im Repository, siehe `.gitignore`):

| Datei in `pfc-install/` | Inhalt |
|---|---|
| `kbus-gateway-3.5.1-reg1-arm64.tar.gz`, `kbus-mosquitto-arm64.tar.gz`, `SHA256SUMS` | Container-Images für den PFC |
| `node-red-pfc-logik-1.6.2.tgz` | Node-Paket mit den Bausteinen (PFC300, Logik, EGSE PUS) |
| `flows.json` | Flow für den PFC (Zyklus, MQTT-Adapter, Modulübersicht; Startwerte 4 DI / 4 DO / 0 AI bis zur Modulliste des Gateways). Beispiele liegen getrennt in `examples/`. |
| `flows-modbus.json` | Gesamtfassung mit zusätzlichem Modbus-Adapter (für Weg 1/2/4 in Abschnitt 14) |

---

## 2. Was man braucht

### 2.1 Übersicht

**Hardware**
- WAGO PFC300 750-8302 mit 24-V-Versorgung
- E/A-Module (750-xxx) und **Endmodul 750-600**
- bei Bedarf Einspeisemodule (z. B. 750-602, 750-612) für die Feldversorgung der Kanäle
- Netzwerk mit DHCP und Internetzugang für den PFC (Port X1), z. B. ein normaler Router. Internet braucht der PFC nur während der Installation (Docker Hub, npm), im Betrieb nicht mehr.

**Arbeitsrechner** (Linux, getestet mit Debian 13 amd64)
- Docker mit `buildx`, `git`, `curl`, `python3`, `ssh`/`scp`
- im selben Netzwerk wie der PFC

**Zugänge**
- WBM-Benutzer `admin` und SSH-Benutzer `root` des PFC. Die Werkseinstellungen stehen im WAGO-Handbuch des PFC300. Aktuelle Firmware verlangt beim ersten Anmelden ein neues Passwort. Passwörter sicher verwahren, sie gehören nicht ins Repository.

### 2.2 Arbeitsrechner

**(Rechner)** Pakete (Debian/Ubuntu):

```bash
sudo apt install docker.io docker-buildx git curl python3 openssh-client
```

```bash
sudo usermod -aG docker $USER
```

Danach einmal ab- und wieder anmelden, damit Docker ohne `sudo` geht.

**(Rechner)** Repository holen und hineinwechseln (Adresse des Repositorys einsetzen):

```bash
git clone <REPOSITORY-URL> nodered-pfc300 && cd nodered-pfc300
```

Alle Befehle mit **(Rechner)** laufen in diesem Ordner.

---

## 3. Hardware aufbauen

1. **PFC spannungslos machen.** WAGO erlaubt das Stecken und Ziehen von E/A-Modulen nur ohne Spannung.
2. Module rechts an den PFC stecken, in der gewünschten Reihenfolge.
3. **Ganz rechts das Endmodul 750-600.** Ohne Endmodul läuft der KBUS nicht.
4. **Feldversorgung:** Der PFC300 hat neben der Systemversorgung eigene Klemmen für die Feldversorgung (+ 24 V / − 0 V). Sie wird über die Leistungskontakte an die Module rechts davon weitergegeben, bis zum nächsten Einspeisemodul. Ausgangsmodule (z. B. 750-597, 750-564, Relais) brauchen sie. **Ohne Feldversorgung schalten Ausgänge nicht bzw. liefern 0 V, obwohl die Software alles richtig vorgibt.** Module mit anderer Spannung (z. B. 750-414 mit 5 V, 750-534 mit 5…14 V) gehören in eine eigene Potentialgruppe hinter ein passendes Einspeisemodul (z. B. 750-602, 750-612).
5. Versorgung einschalten.

Getesteter Minimalaufbau: **PFC300 → 750-414 (4 DI) → 750-515 (4 DO) → 750-600**.

Wichtig für die spätere Zuordnung: Die Kanäle werden **je Klasse von links nach rechts ab 1 gezählt**. Das erste DI-Modul liefert DI 1…n, das nächste DI-Modul zählt dort weiter. Gleiches gilt für DO und AI. Passive Module ohne Prozessdaten (Einspeisemodule, Endmodul) zählen nicht. Details in Abschnitt 8.

---

## 4. Netzwerk und erster Zugang

### 4.1 PFC anschließen und IP-Adresse finden

PFC-Port **X1** mit dem Netzwerk verbinden. Im Auslieferungszustand bezieht der PFC seine Adresse per DHCP.

Adresse finden: in der Geräteliste des Routers (PFC-MACs beginnen mit `00:30:de` und stehen auch auf dem Typenschild) oder **(Rechner)** im selben Netz:

```bash
ip neigh show | grep -i 00:30:de
```

Findet `ip neigh` nichts, einmal das ganze Netz anpingen und erneut schauen (Netzadresse anpassen, hier `192.168.1.x`):

```bash
for i in $(seq 2 254); do ping -c1 -W1 192.168.1.$i >/dev/null 2>&1 & done; wait; ip neigh show | grep -i 00:30:de
```

Empfehlung: im Router eine feste Adresse für den PFC reservieren, damit `PFC_IP` gleich bleibt.

Erreicht der PFC keinen DHCP-Server, behält er seine Werkseinstellung bzw. die zuletzt eingestellte Adresse. Dann im WAGO-Handbuch unter „IP-Adresse einstellen“ nachsehen.

### 4.2 Erreichbarkeit prüfen

**(Rechner)**

```bash
ping -c 3 PFC_IP
```

Im Browser `https://PFC_IP` öffnen (WBM). Das Zertifikat ist selbstsigniert, die Warnung ist zu erwarten.

### 4.3 SSH

**(Rechner)**

```bash
ssh root@PFC_IP
```

Beim ersten Mal den Fingerabdruck bestätigen. Wurde der PFC neu aufgesetzt, hat aber dieselbe IP wie ein früherer, meldet SSH einen geänderten Schlüssel. Dann den alten Eintrag löschen:

```bash
ssh-keygen -R PFC_IP
```

---

## 5. PFC im WBM grundeinrichten

Die Menünamen können je nach Firmware leicht abweichen.

### 5.1 Anmelden und Passwörter

1. WBM `https://PFC_IP` → Anmeldung als `admin`.
2. Passwortänderung durchführen, falls die Firmware danach fragt.
3. Unter **Benutzerverwaltung / Users** das Passwort für `root` (SSH) setzen bzw. ändern.

### 5.2 Firmware prüfen

**(PFC)**

```bash
cat /etc/REVISIONS; uname -m
```

Erwartet: `FIRMWARE=04.10.06(32)` (oder neuer) und `aarch64`.

**(PFC)** Dazu gleich die DAL-Version, die für das Gateway entscheidend ist:

```bash
ls -l /usr/lib/libdal.so* /usr/lib/libpackbus.so*
```

| Ergebnis auf dem neuen PFC | Vorgehen |
|---|---|
| FW 32 und `libdal.so.1.0.1` | genau der getestete Stand, weiter mit 5.3 |
| FW 30 oder 31 | vom Gateway-Autor auf PFC300 getestet. DAL-Version prüfen, normalerweise weiter mit 5.3. |
| **älter als FW 30** | Empfehlung: **Firmware auf den aktuellen Stand bringen**. Firmware-Paket aus dem WAGO Download Center (Artikel 750-8302), Update laut WAGO-Handbuch, z. B. über WBM → Firmware-Update bzw. Software-Upload oder per SD-Karte. Danach diese Tabelle erneut prüfen. |
| **neuer als FW 32** | Ungetestet. DAL-Version prüfen: Bei `1.0.1` sehr wahrscheinlich in Ordnung. Bei anderer Version Abschnitt 6.3. Gateway-Log in Abschnitt 7 genau prüfen. |

Ein neuer PFC kann auch Reste einer früheren Nutzung haben, z. B. ein CODESYS-Projekt oder alte Container. Dann vorher im WBM auf Werkseinstellungen zurücksetzen bzw. `docker ps -a` prüfen und alte Container entfernen.

### 5.3 Uhrzeit (NTP)

WBM → **Uhrzeit/Datum** → **NTP**: Zeitserver eintragen (z. B. `ptbtime1.ptb.de`), aktivieren, Zeitzone **Europe/Berlin**.

Warum das wichtig ist: Mit falscher Uhr scheitern alle Downloads an TLS („certificate … not yet valid“). Dieser PFC stand ab Werk auf 2025-11-18.

Prüfen **(PFC)**:

```bash
date
```

Notlösung ohne NTP (Uhrzeit anpassen):

```bash
date -s "2026-12-02 15:30:00"
```

### 5.4 Docker aktivieren

WBM → **Docker** (je nach Firmware unter „Konfiguration“ oder „Container“) → **aktivieren**, übernehmen.

Prüfen **(PFC)**:

```bash
docker info | grep -iE 'Server Version|Architecture|Docker Root Dir'
```

Erwartet: Serverversion (hier 25.0.4), `aarch64`, Root-Dir `/home/docker`. Der Speicher `/home` hat beim PFC300 etwa 16 GB, das reicht.

### 5.5 CODESYS-Runtime ausschalten

Nur **ein** Programm darf den KBUS steuern. Für diese Lösung ist das das kbus-gateway.

WBM → **PLC Runtime** → **Runtime-Version: None** → übernehmen → **PFC neu starten**.

Alternativ per SSH **(PFC)** (Befehl aus WAGOs eigenem Setup-Skript):

```bash
/etc/config-tools/config_runtime -w runtime-version=0
```

```bash
reboot
```

Prüfen **(PFC)**: Diese Ausgabe muss **leer** sein:

```bash
ps -e -o comm= | grep -xE 'codesys3|plclinux_rt'
```

Ein Prozess `pp_codesys3` (Parameter-Dienst des WBM) läuft auch bei Runtime = None und ist kein Hinweis auf CODESYS. Ein einfaches `ps | grep codesys3` findet ihn trotzdem, deshalb nur exakte Prozessnamen prüfen. So macht es auch `install-gateway.sh`.

### 5.6 Internet und Firewall prüfen

**(PFC)**

```bash
ping -c 2 wago.com
```

```bash
docker pull alpine:3.20
```

- Schlägt `ping` fehl: Gateway und DNS des PFC prüfen (WBM → Netzwerk / TCP/IP), Router mit Internet?
- Scheitert `docker pull` an TLS: Uhrzeit prüfen (5.3).

Die PFC-Firewall (WBM → **Firewall**) hat im Test weder Port 1880 (Node-RED) noch Port 10025 (Baustein EGSE PUS) blockiert. Ist das Dashboard bzw. die EGSE-Schnittstelle später nicht erreichbar, dort den Port (TCP) freigeben.

---

## 6. Bauen

Auf den PFC kommen zwei Container-Images (Gateway, Broker), das Node-Paket mit den Bausteinen und der Flow. Alles wird aus den Quellen gebaut, fertige Builds liegen nicht im Repository.

### 6.1 Was gebaut wird

| Ergebnis | Inhalt | Bauweise |
|---|---|---|
| `kbus-gateway:3.5.1-reg1-arm64` | C-Programm, das den KBUS besitzt und alle DI/DO/AI/AO auf MQTT legt. Version 3.5.1 plus eigener Patch `pfc-install/patches/` (Signalart 750-471 schreibbar, 8.5.1). Lädt zur Laufzeit die WAGO-Bibliotheken der installierten Firmware (`libdal`, `libpackbus`). | Quellcode von GitHub (festgelegter Commit), Cross-Compiler im Debian-Container, kein QEMU, kein vollständiges WAGO-SDK |
| `kbus-mosquitto:arm64` | Mosquitto 2.0.20 mit Konfiguration: Port 1883 ohne Login, WebSocket nur lokal | aus dem Gateway-Projekt, nur Dateien kopieren |
| `node-red-pfc-logik-<version>.tgz` | Bausteine für Node-RED (PFC300, Logik, EGSE PUS) | `npm pack` (lokal oder im Container `node:22-alpine`) |
| `flows.json`, `flows-modbus.json` | Node-RED-Flows | `python3 flow-src/build_flows.py`, nur Standardbibliothek |

### 6.2 Bauen

**(Rechner)**

```bash
./build.sh
```

Nur Flows und Palette, ohne den Gateway-Build (z. B. nach Änderungen an den Bausteinen):

```bash
./build.sh flows palette
```

Der Schritt `images` (`pfc-install/build-images.sh`):
1. klont das Gateway <https://github.com/pfcdiederick/mqtt-kbus-gateway> und checkt den getesteten Commit `3553939` (v3.5.1) aus, spielt die Patches aus `pfc-install/patches/` ein
2. lädt die beiden WAGO-Header-Pakete `dal_1.0.1_arm64.tgz` und `libdbuskbuscommon_1.0.0.0_arm64.tgz` direkt aus dem SDK-Tag `FW30-V04.08.09` von <https://github.com/WAGO/pfc300-firmware-sdk>
3. importiert die Header (`tools/import-sdk-packages.sh` des Gateways)
4. baut beide Images für `linux/arm64`
5. prüft, dass das Gateway mit echtem KBUS-Zugriff gebaut wurde und nicht nur als Simulation
6. legt beide Archive mit `SHA256SUMS` in `pfc-install/` ab

Arbeitsordner: `build/` im Repository (änderbar mit `WORK=…`, steht in `.gitignore`). Dauer etwa 1–3 Minuten plus Downloads.

Die Prüfsummen ändern sich bei jedem Build, weil Zeitstempel einfließen. Das ist normal.

### 6.3 Firmware-Kompatibilität

Das Gateway wird gegen die DAL-Header gebaut. Deren Version muss zur Bibliothek auf dem PFC passen.

**(PFC)**

```bash
ls -l /usr/lib/libdal.so*
```

| PFC zeigt | Bedeutung |
|---|---|
| `libdal.so.1.0.1` | passt zum SDK FW30 (so bei FW 32 getestet) |
| andere Version | in `build-images.sh` ein SDK-Tag mit passendem `dal_<version>_arm64.tgz` wählen (`SDK_TAG`, `PKGS`). Gibt es keins, ist das Risiko unbelegt, siehe Abschnitt 14. |

---

## 7. KBUS-Gateway und Broker installieren

### 7.1 Dateien auf den PFC kopieren

**(Rechner)**

```bash
scp -r pfc-install root@PFC_IP:/root/
```

Optional die Prüfsummen auf dem PFC kontrollieren **(PFC)**:

```bash
cd /root/pfc-install && sha256sum -c SHA256SUMS
```

### 7.2 Installieren, zunächst ohne Watchdog

Ohne Watchdog lassen sich Ausgänge für den Test von Hand schalten.

**(PFC)**

```bash
cd /root/pfc-install && sh install-gateway.sh
```

Das Skript:
1. bricht ab, wenn noch CODESYS läuft (Prozess `codesys3` oder `plclinux_rt`)
2. lädt beide Images (`docker load`)
3. startet `mosquitto` (Host-Netz, Port 1883, Daten in `/home/mosquitto/data`)
4. startet `kbus-gateway`, privilegiert im Host-Netz, mit Zugriff auf die Firmware-Bibliotheken (`/usr/lib`), D-Bus, `/etc/specific` und die KBUS-Geräte. Einstellungen liegen in `/home/kbus-gateway`.
5. zeigt Status, Log und für 5 s die MQTT-Topics

Umgebungsvariablen beim Aufruf: `WATCHDOG=<s>` Schreib-Watchdog (Abschnitt 10, Standard 0 = aus), `REG_WRITE=1` Schreiben der Signalart des 750-471 erlauben (Abschnitt 8.5.1, Standard 0 = aus). Beispiel: `WATCHDOG=2 REG_WRITE=1 sh install-gateway.sh`.

### 7.3 Erwartete Ausgabe

```
[info]  KBUS device opened
[info]  KBUS: 2 modules, error code 0, bits AI=0 AO=0 DI=4 DO=4, ...
[info]  application state set to 'Running'
[info]  module  1: digital 4DI    in   4 bits @0     out   0 bits @0
[info]  module  2: digital 4DO    in   0 bits @0     out   4 bits @0
[info]  channels: 4 DI, 4 DO, 0 AI, 0 AO; ...
[info]  KBUS cycle thread running: SCHED_FIFO priority 40, every 5 ms
[info]  connected to MQTT broker 127.0.0.1:1883 ...
kbus/status online
```

Fehlerbilder stehen in Abschnitt 15.

### 7.4 Zykluszeit festlegen

Das Gateway startet mit 5 ms. Wie lange ein KBUS-Zyklus dauert, hängt von Anzahl und Art der Module ab:

| Aufbau | typische Dauer | längster Zyklus | Ergebnis |
|---|---|---|---|
| 18 Module | 4,1 ms | 16–20 ms | bei 5 und 10 ms Overruns |
| 2 Module (750-414, 750-515) | 0,25 ms | 0,54 ms | unkritisch |

Empfehlung: **20 ms**. Das liegt über gemessenen Ausreißern und weit unter der 50-ms-Grenze, ab der die Module ihre Ausgänge abschalten. Für die Logik mit 100-ms-Takt macht das keinen Unterschied.

**(PFC)** Zykluszeit setzen (wird in `/home/kbus-gateway/kbus-settings.conf` gespeichert):

```bash
mosquitto_pub -t kbus/bus/cycletime/set -m 20
```

**(PFC)** Messen: Statistik zurücksetzen, 2 min warten, auslesen:

```bash
mosquitto_pub -t kbus/bus/resetstatistics/set -m true; sleep 120; mosquitto_sub -t kbus/bus/statistics -C 1
```

| Wert | in Ordnung | sonst |
|---|---|---|
| `errors` | 0 | KBUS-Fehler: Module, Endmodul, Versorgung prüfen |
| `overruns` | 0 | Zykluszeit erhöhen (max. 40 ms) |
| `maxCycleDuration` (µs) | deutlich unter der Zykluszeit | Zykluszeit erhöhen |

### 7.5 Handtest eines Ausgangs

Nur, wenn am Kanal nichts Gefährliches angeschlossen ist. **(PFC)**:

```bash
mosquitto_pub -t kbus/do/1/set -m true
```

```bash
mosquitto_pub -t kbus/do/1/set -m false
```

Die LED am DO-Modul muss mitschalten. Am PFC300 FW 32 erfolgreich getestet.

---

## 8. Hardware am KBUS einlesen

Anders als bei CODESYS gibt es kein „Geräte suchen“ im Engineering-Werkzeug. **Das kbus-gateway liest den KBUS bei jedem Start selbst ein.**

### 8.1 Wie das Einlesen funktioniert

1. Beim Start öffnet das Gateway den KBUS über die WAGO-Bibliotheken der Firmware (ADI/DAL, `libpackbus`).
2. Es fragt über die KBUS-Info-Schnittstelle (D-Bus) jedes Modul ab: Position, Typcode, Bit-Offsets und -Größen.
3. Daraus baut es die Kanalliste:

| Modulart | wird zu | Nummerierung |
|---|---|---|
| digitales Modul (Typcode Bit 15 gesetzt) | jedes Eingangsbit ein `DI`, jedes Ausgangsbit ein `DO` | je Klasse ab 1, von links nach rechts |
| analoges Modul nur mit Eingangsdaten | je 16-Bit-Wort ein `AI` (Rohwert) | ab 1, von links nach rechts |
| analoges Modul nur mit Ausgangsdaten | je Wort ein `AO` | ab 1 |
| komplexe Module (Daten in beide Richtungen, z. B. Zähler, serielle Module, 750-495) | **keine Kanäle**, nur Rohdaten über `kbus/module/<pos>/…` | – |
| passive Module (Einspeisung, Endmodul) | nicht am KBUS sichtbar | – |

Die Nummerierung entspricht dem E/A-Abbild in CODESYS.

### 8.2 Erkannte Hardware anzeigen

**(PFC)** Modulliste und Kanäle aus dem Log:

```bash
docker logs kbus-gateway 2>&1 | grep -E 'KBUS:|module |channels'
```

**(PFC)** dieselbe Liste als JSON mit den Kanalnummern je Modul:

```bash
mosquitto_sub -t kbus/modules -C 1
```

Beispiel des Minimalaufbaus:

```json
[{"position":1,"name":"digital 4DI","typeCode":33793,"channels":{"di":[1,2,3,4]}},
 {"position":2,"name":"digital 4DO","typeCode":33794,"channels":{"do":[1,2,3,4]}}]
```

**(PFC)** alle aktuellen Werte:

```bash
mosquitto_sub -t 'kbus/di/#' -t 'kbus/do/#' -t 'kbus/ai/#' -v -C 30
```

### 8.3 Ablauf bei Änderungen am Modulaufbau

1. Aktuellen Stand sichern (Abschnitt 13.1).
2. **PFC spannungslos machen**, Module ändern, Endmodul 750-600 wieder ans Ende, einschalten.
3. Das Gateway startet automatisch und liest den neuen Aufbau ein. Ohne Neustart geht es auch mit einem erneuten Einlesen:

   ```bash
   mosquitto_pub -t kbus/bus/rescan/set -m true
   ```

4. Modulliste prüfen, am einfachsten auf der Dashboard-Seite **Module** (8.7): Stimmen Anzahl der Module und Kanäle mit dem Aufbau überein? Liefert ein Modul keine Kanäle, siehe 8.4. Passt alles, dort **„Aktuellen Stand als Referenz übernehmen“**.
5. Zykluszeit neu messen (7.4). Mehr Module bedeuten längere Zyklen.
6. **Kanalzahlen in Node-RED:** werden mit dem MQTT-Adapter **automatisch** übernommen. Der Adapter liest `kbus/modules` und setzt DI/DO/AI/AO in `global.hw`. Der Node „Eingänge + Modulliste“ zeigt sie an (z. B. „4 Module: 4 DI, 4 DO, 0 AI, 0 AO“). Die Werte im Node **„Hardware“** gelten nur bis zur ersten Modulliste und für den Modbus-Adapter.

7. Im Editor prüfen: Bausteine, deren Kanal nicht mehr existiert, zeigen einen roten Status („DO 9 existiert nicht“). Kanalnummern anpassen, deploy.

### 8.4 Module ohne Kanäle

Im ersten, großen Aufbau (18 Module) meldete das Gateway 8 Module mit 0 Bit Prozessdaten (Typcodes 39075, 39143, 45283). Diese Module lassen sich weder lesen noch schalten. Mögliche Ursachen:
- Modultyp, den das Gateway nicht kennt
- Modul ohne Prozessdaten in der aktuellen Einstellung

Wahrscheinlichste Erklärung: Im großen Aufbau steckten mehrere Einspeisemodule (750-602, -612) und die Busverlängerung (750-627/-628). Diese Module haben keine Prozessdaten, werden vom KBUS aber offenbar mitgezählt. Belegt ist das nicht, es passt aber zur Anzahl.

Vorgehen:
1. Bestellnummer des Moduls an dieser **KBUS-Position** bestimmen.
2. Im Modul-Datenblatt prüfen, ob es Prozessdaten hat.
3. Wird das Modul gebraucht und bleibt ohne Kanäle: Das ist eine Grenze dieser Lösung (Abschnitt 14).

### 8.5 Analogwerte

- Das Gateway liefert **Rohwerte** 0…65535 (`kbus/ai/<n>`, `kbus/ao/<n>`). Node-RED wandelt Eingänge in vorzeichenbehaftete Werte −32768…32767 um.
- WAGO-Standardformat: **Messbereichsendwert = 32767** (0x7FFF), z. B. 10 V = 32767, 20 mA = 32767. Temperaturmodule: **1 Digit = 0,1 °C** (215 = 21,5 °C).
- Die Bausteine **Eingang AI** und **Ausgang AO** rechnen das über die **Signalart** in technische Werte um (°C, Ω, V, mA oder benutzerdefiniert). Details: Abschnitt 11.1 (Signalarten).
- Der Dashboard-Thermostat (Funktionsart 4) erwartet weiterhin den Rohwert in 0,1 °C. Der Baustein **Thermostat** arbeitet in °C.
- **Messbereich bzw. Sensortyp** eines Moduls (Pt100/Pt1000/Ni1000 beim 750-450/451, Thermoelement-Typ beim 750-498, 0–10 V/±10 V/4–20 mA beim 750-471/497/564/597) wird **im Modul** eingestellt. Das Gateway kann das nicht (Ausnahme: Signalart des 750-471, Abschnitt 8.5.1). Werkzeug ist WAGO-I/O-CHECK (Windows), und dafür darf das Gateway den KBUS nicht belegen: vorher `docker stop kbus-gateway`, danach `docker start kbus-gateway`. Ob I/O-CHECK am PFC300 mit Runtime None funktioniert, ist **nicht geprüft**. Ohne Änderung gilt die Werkseinstellung des Moduls laut Datenblatt. **Lesen** geht dagegen ohne I/O-CHECK: Das Gateway liest Modulregister per MQTT (`kbus/module/<pos>/reg/get` mit `{"table":<Kanal−1>,"register":6}`, Antwort auf `kbus/module/<pos>/reg/value`; nur lesend). Register 6 ist das Statusbyte des Kanals; die Seite „Module“ zeigt es für Analogein- und -ausgangsmodule als Diagnose an (Abschnitt 8.7). Schreiben (Einstellungen ändern) kann das Original-Gateway absichtlich nicht, und WAGO veröffentlicht die Belegung der Einstellregister nicht. Einzige dokumentierte Ausnahme: Signalart des 750-471 (Register 32, Bits 0–3), mit eigenem Patch schreibbar, Abschnitt 8.5.1.

### 8.5.1 Signalart des 750-471 ohne I/O-CHECK umstellen

Das Gateway dieses Projekts ist um **gesichertes Schreiben** einer einzigen Einstellung erweitert: die **Signalart je Kanal des 750-471** (Register 32, Bits 0–3, Handbuch 750-471 Tabelle 19). Alles andere bleibt gesperrt. Patch: `pfc-install/patches/mqtt-kbus-gateway-reg-write.patch`, Gateway-Version `3.5.1-reg1`.

| Wert | Signalart | Wert | Signalart |
|---|---|---|---|
| 0 | Kanal aus | 4 | 4–20 mA (meldet Drahtbruch < 1 mA) |
| 1 | 0–10 V | 5 | 3,6–21 mA (NE43, meldet Drahtbruch) |
| 2 | ±10 V | 6 | ±20 mA |
| 3 | 0–20 mA | 7 | ±200 mV |

- **Aus**, solange das Gateway nicht mit `REG_WRITE=1` installiert ist: `WATCHDOG=2 REG_WRITE=1 sh install-gateway.sh`. Ohne diese Einstellung abonniert es `reg/set` gar nicht.
- **Ablauf je Befehl:** Register lesen → nur Bits 0–3 ersetzen → schreiben → zurücklesen. `ok` nur, wenn der zurückgelesene Wert stimmt. Andere Module, andere Register und Werte > 7 lehnt das Gateway ab.
- **Im Browser:** Seite „Module“ (`/dashboard/module`), Zeile des 750-471, Bereich „Signalart je Kanal“. Die Seite liest Register 32 alle 15 s, zeigt die eingestellte Signalart je Kanal und rechnet die Messwerte in V bzw. mA um. Neue Signalart wählen → **übernehmen** → Rückfrage bestätigen. Ergebnis erscheint neben dem Kanal („umgestellt auf …“, „nicht geschrieben: …“ oder „keine Antwort“, wenn das Gateway ohne `REG_WRITE=1` läuft). Die Seite sendet immer mit Codewort.
- **Per MQTT** (ohne Retain, `table` = Kanal am Modul − 1):

  ```bash
  mosquitto_pub -h PFC_IP -t kbus/module/12/reg/set -m '{"table":1,"register":32,"value":3,"unlock":true,"id":"x"}'
  ```

  Antwort auf `kbus/module/12/reg/value`, z. B. `{"table":1,"register":32,"write":true,"before":48996,"value":48995,"changed":true,"ok":true,"id":"x"}`. **Das Codewort ist nötig:** Ohne `"unlock":true` nimmt der 750-471 den Wert nicht an (Antwort „write had no effect“). Mit `"unlock":true` schreibt das Gateway vorher 0x1235 in Register 31 und danach wieder 0 (so bei 750-563/-645 dokumentiert, beim 750-471 nicht, aber am PFC300 bestätigt).
- **Die Einstellung bleibt im Modul gespeichert:** am PFC300 geprüft (2026-12-04): AI 32 über die Seite „Module“ von ±10 V auf 0–20 mA gestellt, PFC neu gestartet, danach weiter 0xBF63 (0–20 mA). Nicht dokumentiert bleibt, was die oberen Bits von Register 32 bedeuten (das Gateway lässt sie unverändert). Vorher den alten Wert notieren (`reg/get`, Register 32 jedes Kanals); zurück geht es mit demselben Befehl und dem alten Wert.
- Nach dem Umstellen auch im Baustein **Eingang AI** die passende Signalart wählen.
- **Getestet** (2026-12-04, PFC300, 750-471 an Pos. 12): Register 32 aller Kanäle vorher 0xBF64 (4–20 mA). AI 32 ohne Codewort: keine Wirkung. Mit Codewort: 0xBF64 → 0xBF63 (0–20 mA), Register 31 danach 0, Status AI 32 von 0x60 (Drahtbruch) auf 0, andere Kanäle unverändert, KBUS ohne Fehler und Overruns. Lokal in der Simulation: Ablehnung anderer Module, Register, Kanäle und Werte, Schreiben ohne Wirkung, Standard ohne `REG_WRITE`.

### 8.6 Unterstützte Module und Nutzung in Node-RED

Alle Module laut WAGO-Modulindex. Prozessabbild nach WAGO-Standardformat. Am Gerät geprüft (2026-12-02/03): Erkennung und Kanalzuordnung eines Aufbaus mit 18 Modulen (u. a. 750-597, -564, -471, -483, -450, -451, -498, -497 und digitale Module), Eingänge und Ausgänge mit 750-414/-515, Ausgangsspannung am 750-597. Die übrigen Angaben stammen aus den WAGO-Datenblättern.

| Modul | Funktion | Kanäle im Gateway | Baustein in Node-RED | Hinweise |
|---|---|---|---|---|
| 750-402 | 4 DI 24 V DC, 3 ms | 4 DI | Eingang DI | |
| 750-414 | 4 DI **5 V DC**, 0,2 ms | 4 DI | Eingang DI | 5-V-Signale, nicht 24 V. Am Gerät geprüft ✔. **Achtung Feldversorgung:** nicht in einer 24-V-Potentialgruppe betreiben (eigenes Einspeisemodul mit 5 V bzw. Datenblatt prüfen). |
| 750-1405 | 16 DI 24 V DC | 16 DI | Eingang DI | |
| 750-504 | 4 DO 24 V DC, 0,5 A | 4 DO | Ausgang DO | |
| 750-530 | 8 DO 24 V DC, 0,5 A | 8 DO | Ausgang DO | |
| 750-534 | 8 DO **5…14 V DC**, 1 A | 8 DO | Ausgang DO | Versorgung 5…14 V über Einspeisung |
| 750-1504 | 16 DO 24 V DC | 16 DO | Ausgang DO | |
| 750-515 | 4 DO Relais AC 250 V, 2 A, Schließer | 4 DO | Ausgang DO | Am Gerät geprüft ✔ |
| 750-517 | 2 DO Relais AC 250 V, 1 A, **Wechsler** | 2 DO | Ausgang DO | |
| 750-543 | 2 DO Relais (Schließer) | 2 DO | Ausgang DO | [Produktseite](https://www.wago.com/de/io-systeme/2-kanal-relaisausgang/p/750-543) |
| 750-450 | 4 AI RTD (Pt100 u. a.), konfigurierbar | 4 AI | Eingang AI, Signalart **Temperatur** oder **Widerstand in Ω** (18,5…390 Ω in Pt100-Einstellung) | Gateway liefert zusätzlich `kbus/module/<pos>/temperature/<n>` |
| 750-451 | 8 AI RTD, konfigurierbar | 8 AI | Eingang AI, **Temperatur** | |
| 750-498 | 8 AI Thermoelemente, konfigurierbar | 8 AI | Eingang AI, **Temperatur** | Thermoelement-Typ im Modul einstellen |
| 750-471 | 4 AI Spannung/Strom, 16 Bit, galv. getrennt | 4 AI | Eingang AI, Signalart passend zum eingestellten Bereich | Bereich je Kanal im Modul. Statusbyte 0x60 = Drahtbruch (< 1 mA, nur 4–20 mA) und 0x50 = Überlast werden auf der Seite „Module“ als Text angezeigt. |
| 750-483 | 2 AI 0…30 V DC, differenziell | 2 AI | Eingang AI, **0…30 V** | Skalierung (30 V = 32767) laut Datenblatt prüfen |
| 750-497 | 8 AI 0…10 V / ±10 V | 8 AI | Eingang AI, **0…10 V** oder **±10 V** | |
| 750-564 | 4 AO Spannung/Strom, galvanisch getrennt | 4 AO ✔ (am Gerät erkannt; Status über Register 6, Seite „Module“) | **Ausgang AO**, Signalart passend zum Modulbereich | Klemmen je Kanal: +AO/−AO (1/9, 3/11, 5/13, 7/15) und Sense +S/−S (2/10, 4/12, 6/14, 8/16). **Bezug ist −AO des Kanals, nicht 0 V des PFC.** Sense-Leitungen an +AO/−AO brücken, sonst rote Fehler-LED. Am Gerät (2026-12-02) offenbar auf **Stromausgang** eingestellt (offen gemessen 22,5 V). Bestätigung mit Lastwiderstand und Entscheidung Strom/Spannung stehen aus. |
| 750-597 | 8 AO 0…10 V / ±10 V | 8 AO ✔ | **Ausgang AO**, **0…10 V** oder **±10 V** | Am Gerät geprüft: 5,0 V vorgegeben → 5,0 V gemessen ✔ (2026-12-02) |
| 750-610 | Einspeisung 24 V **mit Diagnose** und Sicherung | 2 DI (Diagnosebits) | Eingang DI | Bedeutung der zwei Bits laut Datenblatt (Spannung/Sicherung). Sie zählen in der DI-Nummerierung mit! |
| 750-602 | Einspeisung 24 V, passiv | – | – | keine Prozessdaten |
| 750-612 | Einspeisung AC/DC 230 V, passiv | – | – | keine Prozessdaten |
| 750-613 | Einspeisung mit **Busversorgung** 24 V | – | – | versorgt die Busteilnehmer dahinter mit 5 V. Bei vielen Modulen nötig (Summenstrom laut Datenblatt). |
| 750-627 / 750-628 | Busverlängerung End-/Koppelmodul | – | – | verbindet zweite Modulreihe. Endmodul 750-600 dann am Ende der letzten Reihe. |

**Kanalzählung bei gemischtem Aufbau:** Je Klasse von links nach rechts. Beispiel: PFC → 750-402 (DI 1–4) → 750-610 (DI 5–6) → 750-1405 (DI 7–22). Die tatsächliche Zuordnung zeigt immer `kbus/modules` (8.2).

**Alle Module gleichzeitig** ergäben 26 DI, 44 DO, 34 AI und 12 AO (mit 750-610). So viele Module verlängern den KBUS-Zyklus deutlich, siehe 7.4. Nach dem Stecken die Statistik messen, Zykluszeit ggf. auf 20–40 ms. Zur Busversorgung das Datenblatt des PFC300 und des 750-613 beachten.

### 8.7 Seite „Module“: erkannte Hardware prüfen und mit Referenz vergleichen

Eigene Dashboard-Seite: **`http://PFC_IP:1880/dashboard/module`** (im Dashboard auch über das Menü ☰ → „Module“). Sie wird jede Sekunde aktualisiert.

**Was sie zeigt:**

| Bereich | Inhalt |
|---|---|
| Kopfzeile (farbig) | Ergebnis des Abgleichs: grün „entspricht der Referenz“, rot „n Abweichung(en)“, grau „noch keine Referenz“ |
| Gateway-Zeile | Gateway online/offline, Zykluszeit, typische und maximale Zyklusdauer, Fehler, Overruns, Kanalzahlen DI/DO/AI/AO |
| Tabelle, eine Zeile je KBUS-Modul | **Pos.** (1 = direkt neben dem PFC) · **erkannt**: Name laut Gateway (z. B. „digital 4DI“, „75x-597“) mit Art und bei Analogmodulen der vermuteten Bestellnummer · **Typcode** · **Bestellnr./Notiz** (frei eintragbar, wird gespeichert) · **Kanäle** (z. B. „AO 9–12“) · **aktuelle Werte** (DI/DO als Kästchen, grün = EIN; AI/AO als Rohwert mit % vom Endwert, Temperaturmodule in °C, Widerstandsfühler-Module zusätzlich in Ω (Pt100-Kennlinie); „Fühlerfehler“ bei 32767/−32768, bei Widerstandsfühler-Modulen 750-450/-451/-461/-464 „Fühler fehlt / Drahtbruch“ ab 850,0 °C = Bereichsende, das zeigt ein offener Eingang) · bei **Analogmodulen** zusätzlich die **Diagnose** aus dem Statusregister jedes Kanals (Eingänge: vom Gateway gemeldet `kbus/ai/<n>/status`, Messbereich unter-/überschritten, Anwendergrenzen, Drahtbruch / Fühler fehlt; 750-471 mit eigener Tabelle laut Handbuch: Drahtbruch = Strom < 1 mA, nur in den Bereichen 4–20 mA und 3,6–21 mA, bei unbelegten Kanälen normal; Überlast = > 22 mA bzw. < −14 mA; Bereich unter-/überschritten; Anwendergrenzen; je Kanal wird nur der wichtigste Fehler gemeldet; Ausgänge: reihum gelesen, ca. alle 3 s, 750-597 „Feldversorgung 24 V fehlt / zu niedrig“ = rote LED 9, 750-564 Drahtbruch/Ausgang offen, Kurzschluss, Verdrahtungsfehler, Feldversorgung; andere AO-Module: Rohwert; digitale Module haben keine Register), Fehler auch als roter Kasten „Moduldiagnose“ oben · beim **750-471** die **Signalart je Kanal** mit Auswahl und „übernehmen“ (8.5.1), Messwerte dann in V/mA · **Abgleich** |
| rote Zeilen „— fehlt —“ | Module, die in der Referenz stehen, aber nicht mehr erkannt werden |

**Hardware mit Software vergleichen:**

1. Seite öffnen und Zeile für Zeile mit den gesteckten Modulen vergleichen: Position, Art (digital/analog), Kanalzahl.
2. Digitale Module meldet der KBUS nur als „digital 4DI“ o. ä., ohne Bestellnummer. Die Bestellnummer in die Spalte **Bestellnr./Notiz** eintragen (Enter oder Feld verlassen). Sie wird im Speicher `persist` gesichert und bleibt nach Neustarts erhalten.
3. Stimmt alles: **„Aktuellen Stand als Referenz übernehmen“**. Ab jetzt vergleicht Node-RED die erkannten Module laufend mit dieser Referenz. Verglichen werden je Position Typcode und Kanäle.
4. Bei einer Abweichung (Modul getauscht, umgesteckt, ausgefallen, neu) wird die Kopfzeile rot. Die betroffenen Zeilen sind markiert (**geändert**, **neu**, **fehlt**), bei „geändert“ mit dem Referenzstand. Der Knoten „Modulübersicht + Abgleich“ im Tab „Modulübersicht“ zeigt im Editor einen roten Status, das Ergebnis steht zusätzlich in `global.hwCheck` (für eigene Logik nutzbar).
5. Nach einem gewollten Umbau die neue Bestückung prüfen und erneut als Referenz übernehmen. **„Referenz löschen“** schaltet den Abgleich ab.

Hinweise:
- Wird ein Modul aus der Mitte entfernt, verschieben sich alle Positionen dahinter. Sie erscheinen dann alle als „geändert“, das ist richtig.
- Die Werte von DO und AO sind die **Rückmeldung des Gateways**, also was tatsächlich am Modul ausgegeben wird.
- Passive Module (Einspeisungen, Busverlängerung, Endmodul) erscheinen nicht oder ohne Kanäle (8.4).
- Die Seite funktioniert nur mit dem MQTT-Adapter (kbus-gateway). Der Modbus-Adapter liefert keine Modulliste.
- Lokal getestet (2026-12-02): Anzeige, Referenz übernehmen, Abweichung beim Entfernen eines Moduls, Notizen und Referenz nach Neustart erhalten. Am PFC300 eingespielt (2026-12-02): zeigt 750-597 (AO 1–8), 750-564 (AO 9–12), 4DO (DO 1–4), Zyklus 20 ms, 0 Fehler. Stand 2026-12-03: 18 Module (24 DI, 44 DO, 34 AI, 12 AO), Referenz übernommen, alle „passt“, Zyklusdauer 4,2–5,2 ms bei 20 ms, 0 Overruns; offene Pt100-Eingänge (750-450/-451) werden als „Fühler fehlt / Drahtbruch“ angezeigt.
- AO-Diagnose (2026-12-03): lokal mit Testdaten geprüft (Abfrage reihum, Zuordnung der Antworten, Texte 750-597/750-564, unbekanntes Modul, Lesefehler, Gateway offline). Am PFC300: 750-597 ohne 24 V meldete 0x60 (= LED 9), nach Wiederherstellen „Status OK“; 750-564 ohne Last 0x50 „Drahtbruch / Ausgang offen“ auf allen Kanälen. KBUS-Statistik während der Abfrage unverändert (keine neuen Fehler/Overruns). Erweitert auf Eingänge (2026-12-03): Register aller 12 Module gelesen; 7 Analogmodule liefern Status, Kennung (Register 8) und Firmware (Register 9), digitale Module haben keine Register. Anzeige am PFC300: offene Eingänge von 750-450/-451/-498/-471 als „Drahtbruch / Fühler fehlt (0x60)“, angeschlossener Kanal „Status OK“, 750-497 „Status OK“. 750-471 mit eigener Bit-Tabelle (2026-12-04): Mock-Test 0x60/0x50 → „Drahtbruch: Strom < 1 mA …“ und „Überlast …“; am PFC300 zeigen die offenen Kanäle AI 29–32 „alle AI: Drahtbruch: Strom < 1 mA“.

---

## 9. Node-RED installieren

### 9.1 Kanalzahlen im Flow vorab setzen

`pfc-install/flows.json` startet mit **4 DI, 4 DO, 0 AI**. Mit dem MQTT-Adapter ersetzt der Flow diese Startwerte nach dem Start automatisch durch die vom Gateway erkannten Kanalzahlen (8.3, Schritt 6), Anpassen ist dann **nicht nötig**. Nur für den Modbus-Adapter die Werte im Editor (Node „Hardware“) oder vorher in der Datei setzen:

**(Rechner)** nach `./build.sh flows`, Beispiel für 16 DI, 8 DO und 2 AI:

```bash
cd pfc-install && sed -i 's/DI: 4, /DI: 16,/; s/DO: 4, /DO: 8, /; s/AI: 0 /AI: 2 /' flows.json && grep -o 'DI: [0-9]*\|DO: [0-9]*\|AI: [0-9]*' flows.json
```

Erwartete Ausgabe des `grep`: `DI: 16`, `DO: 8` und `AI: 2`.

### 9.2 Installieren

Ist der Ordner `pfc-install` noch nicht auf dem PFC: Abschnitt 7.1. Nach Änderungen an `flows.json` nur diese Datei erneut kopieren **(Rechner)**:

```bash
scp pfc-install/flows.json root@PFC_IP:/root/pfc-install/
```

**(PFC)**

```bash
cd /root/pfc-install && sh install-nodered.sh
```

Das Skript:
1. bricht ab, wenn die Uhr vor 2026 steht
2. legt `/home/nodered/data` an und sichert eine vorhandene `flows.json` (`flows.json.bak-<Datum>`)
3. kopiert den Flow, setzt die Rechte (Benutzer 1000)
4. lädt `nodered/node-red:4.1.18-22` (etwa 400 MB)
5. startet den Container `nodered` (Host-Netz, `TZ=Europe/Berlin`, `--restart unless-stopped`)
6. wartet, bis Node-RED `settings.js` angelegt hat
7. installiert `@flowfuse/node-red-dashboard@1.38.0` und die Logikbausteine `node-red-pfc-logik` aus dem `.tgz` im selben Ordner (braucht etwa 1 min)
8. schaltet in `settings.js` den Dateispeicher `persist` ein. Inhalt siehe [`settings-ergaenzung.js`](settings-ergaenzung.js):

   ```javascript
   contextStorage: { default: { module: "memory" }, persist: { module: "localfilesystem", config: { flushInterval: 5 } } },
   ```

9. startet Node-RED neu und zeigt das Log

Erwartet am Ende:

```
[info] Context store  : 'persist' [module=localfilesystem]
[info] [ui-base:PFC300] Node-RED Dashboard 2.0 (v1.38.0) started at /dashboard
[info] Started flows
```

Die Warnung „Encrypted credentials not found“ und der Hinweis auf `credentialSecret` sind harmlos. Der Flow enthält keine Zugangsdaten.

Die am Ende angezeigte Adresse ist die des PFC (über die Standardroute ermittelt). Hat er mehrere Schnittstellen, gilt die Adresse, unter der der Arbeitsrechner ihn erreicht.

### 9.3 Prüfen

Im Browser:
- Dashboard: `http://PFC_IP:1880/dashboard/module` → **„I/O OK“**, Gateway online, Module mit Kanälen (8.7)
- Editor: `http://PFC_IP:1880`. Im Tab „PFC Zyklus“ zeigt der Node „Zyklus (Ausgänge)“ den Status „läuft, DO 0000“.

### 9.4 Was der Flow enthält

| Tab | Aufgabe |
|---|---|
| **PFC Zyklus** | Node „Hardware“ (Kanalzahlen bis zur ersten Modulliste) · „Takt 100 ms“ → „Zyklus (Ausgänge)“: sammelt `global.doReq`/`aoReq` der Bausteine, schaltet ohne gültige Eingangsdaten alles ab, sendet an den Adapter. **Nicht ändern.** |
| **Modulübersicht** | Seite `/dashboard/module` (8.7) |
| **I/O-Adapter MQTT (kbus-gateway)** | `mqtt in kbus/#` → Eingänge in `global.io`, Modulliste → Kanalzahlen, Rückmeldung `kbus/do/all`/`kbus/ao/all`, Statusbytes `kbus/ai/<n>/status` · Gültigkeit nur bei `kbus/status online` und verbundenem Broker · Ausgänge als `kbus/do/all/set` und `kbus/ao/all/set` (bei Änderung sofort, sonst jede Sekunde) · LED-Befehle `pfc/led/u<n>/set` · „AO-Status abfragen“ (Register 6 reihum) · Moduleinstellungen der Seite „Module“ (Signalart 750-471) |

Nicht im Flow enthalten, bei Bedarf importieren (Editor ☰ → Import → Datei): Tab **„Logik grafisch (Beispiel)“** (`examples/logik-beispiel.json`, Abschnitt 11.1) und Tab **„EGSE Beispiel“** (`examples/egse-beispiel.json`, Abschnitt 11.5). Eigene Logik-Tabs legt man direkt im Editor an.

Verhalten bei Störungen:
- Eingangsdaten älter als 500 ms → **alle Ausgänge aus**, Seite „Module“ zeigt „I/O GESTÖRT“
- Fällt Node-RED aus → der Watchdog im Gateway schaltet nach 2 s ab (Abschnitt 10)

---

## 10. Schreib-Watchdog einschalten

Der Watchdog im Gateway schaltet **alle Ausgänge auf 0**, wenn 2 s lang niemand schreibt, also wenn Node-RED hängt, abstürzt oder gestoppt ist. Node-RED schreibt mindestens jede Sekunde.

**(PFC)** Gateway mit Watchdog neu starten. Images und gespeicherte Zykluszeit bleiben erhalten:

```bash
cd /root/pfc-install && WATCHDOG=2 sh install-gateway.sh
```

Im Log muss stehen: `config: write watchdog 2 s: no write or watchdog/set for that long -> outputs 0`, und `kbus/watchdog ok`.

Ab jetzt lassen sich Ausgänge **nicht mehr von Hand** per `mosquitto_pub` dauerhaft schalten. Sie fallen nach 2 s ab, sobald Node-RED nicht schreibt. Steuert Node-RED, überschreibt es jeden Handbefehl ohnehin binnen 1 s.

---

## 11. Logik erstellen

Die Logik wird im **Node-RED-Editor** (`http://PFC_IP:1880`) aus Bausteinen zusammengesteckt. Typische Funktionen: Eingang direkt an Ausgang, Stromstoß, Treppenlicht, Thermostat, Grenzwert, UND/ODER/NICHT, Verzögerung.

### 11.1 Bausteine

Eingänge, Funktionsblöcke und Ausgänge sind eigene Nodes und werden mit Drähten verbunden. Die Bausteine stehen in der Palette links in drei Kategorien (Paket `node-red-pfc-logik`, Quellcode in [`node-red-pfc-logik/`](node-red-pfc-logik/)):

- **PFC300**: Ein- und Ausgänge des Controllers. Eingang DI, Eingang AI, Ausgang DO, Ausgang AO, LED U1–U6.
- **Logik**: allgemeine Bausteine, **unabhängig vom PFC** mit jeder Node-RED-Quelle nutzbar (`inject`, Dashboard, MQTT, HTTP …). Stromstoß, Treppenlicht, Thermostat, Grenzwert, UND, ODER, NICHT, Verzögerung.
- **EGSE**: Baustein **EGSE PUS**, PUS-C-Schnittstelle zu einer Leitstelle (Abschnitt 11.5).

Node-RED selbst bringt keine UND-/ODER-Bausteine mit, deshalb sind sie Teil des Pakets.

| Baustein | Farbe | Eingang → Ausgang | Einstellungen | Verhalten |
|---|---|---|---|---|
| **Eingang DI** | grün | – → `true/false` | DI-Nr., Name | sendet bei Änderung |
| **Eingang AI** | grün | – → Zahl / `null` | AI-Nr., **Signalart**, Nachkommastellen, Totband, Name | Wert in technischer Einheit (°C, Ω, V, mA, benutzerdefiniert), sendet bei Änderung. `null` bei Fühlerfehler (nur Temperatur), fehlendem Kanal oder fehlenden Daten |
| **Ausgang DO** | orange | `true/false` → – | DO-Nr., Name | schaltet den Ausgang |
| **Ausgang AO** | orange | Zahl → – | AO-Nr., **Signalart**, Name | rechnet den Wert in den Rohwert um, begrenzt auf den Bereich. 0 bis zum ersten Wert und bei Störung. |
| **Stromstoß** | blau | Signal → Signal | Name | jede steigende Flanke schaltet um. Zustand bleibt nach Neustart. `msg.topic = "reset"` → AUS. |
| **Treppenlicht** | blau | Signal → Signal | Laufzeit (s) | Flanke → EIN für Laufzeit, nachtriggerbar |
| **Thermostat** | blau | Temperatur in °C → Signal | Sollwert (°C), Hysterese (K), Heizen/Kühlen | wie Funktionsart THERMOSTAT. Ohne Messwert AUS. |
| **Grenzwert** | blau | Zahl → Signal | über/unter, Grenzwert, Hysterese | EIN über (bzw. unter) dem Grenzwert, AUS mit Hysterese. Ohne Messwert AUS. |
| **LED U1–U6** | orange | Signal oder Befehl → – | LED, Farbe/Blinken bei EIN und bei AUS, Blinktakt | schaltet eine Anwender-LED auf der PFC-Front (Abschnitt 11.2) |
| **UND / ODER** | grau | Signale → Signal | Anzahl Eingänge | Eingänge werden über den Namen des vorgeschalteten Bausteins unterschieden |
| **NICHT** | grau | Signal → Signal | – | invertiert |
| **Verzögerung** | blau | Signal → Signal | Einschalt- oder Ausschaltverzögerung, Zeit (s) | EIN erst nach Zeit bzw. AUS erst nach Zeit |

**Signalarten** (Eingang AI / Ausgang AO):

| Signalart | Rohwert → Wert | Module |
|---|---|---|
| Temperatur (nur AI) | 1 Digit = 0,1 °C, 32767/−32768 = Fühlerfehler. **Achtung:** Widerstandsfühler-Module (750-450/-451) melden einen offenen Eingang als 850,0 °C (Bereichsende). Ab Paket 1.4.0 erkennt der Baustein das über die Modulliste des Gateways und gibt `null` aus („Fühler fehlt / Drahtbruch“), der Thermostat schaltet dann aus. Mit dem Modbus-Adapter (keine Modulliste) bleibt es bei 850 | 750-450, -451, -498 |
| Widerstand in Ω (nur AI) | Modul in **Werkseinstellung Pt100**: es misst den Widerstand und meldet ihn als Pt100-Temperatur (0,1 °C/Digit); der Baustein rechnet über die Pt100-Kennlinie (IEC 60751) zurück. Bereich 18,52 Ω (−200 °C) … 390,48 Ω (850 °C), Auflösung ca. 0,04 Ω, Genauigkeit ca. ±0,25 Ω (±0,6 K). Fehler und offener Eingang wie bei Temperatur → `null`. Größere Widerstände (Potentiometer 0…1,2 kΩ / 0…5 kΩ) nur nach Umstellen des Moduls mit WAGO-I/O-CHECK, dann „Benutzerdefiniert“ nach Handbuch. Ab Paket 1.5.0 | 750-450, -451 |
| 0 … 10 V | 0…32767 → 0…10 V | 750-497, -471, -597, -564 |
| ±10 V | −32768…32767 → −10…+10 V | 750-497, -471, -597, -564 |
| 0 … 20 mA | 0…32767 → 0…20 mA | 750-471, -564 |
| 4 … 20 mA | 0…32767 → 4…20 mA | 750-471, -564 |
| 0 … 30 V | 0…32767 → 0…30 V | 750-483 |
| Rohwert (mit/ohne Vorzeichen) | unverändert | alle |
| Benutzerdefiniert | Gerade durch zwei Punkte, eigene Einheit (z. B. 0 → 0 bar, 32767 → 10 bar) | Sensoren mit eigener Kennlinie |

**Vorgehen im Editor** (`http://PFC_IP:1880`):

1. Tab anlegen (**+** oben) oder den Beispiel-Tab **„Logik grafisch (Beispiel)“** importieren (unten).
2. Bausteine aus den Paletten **PFC300** und **Logik** auf die Fläche ziehen.
3. Doppelklick auf einen Baustein, Kanalnummer bzw. Parameter und einen **sprechenden Namen** eintragen (z. B. „Taster Flur“, „Licht Flur“).
4. Ausgang eines Bausteins (rechter Punkt) auf den Eingang des nächsten (linker Punkt) ziehen. Ein Ausgang darf an mehrere Bausteine gehen.
5. **Übernahme (deploy)** oben rechts. Die Logik läuft sofort. Unter jedem Baustein zeigt der Status den aktuellen Zustand (EIN/AUS, Temperatur, „läuft nach“ …).

**Beispiel-Tab** `examples/logik-beispiel.json` (nicht im Flow; Import im Editor über ☰ → Import → Datei. Er kommt **deaktiviert**, weil er sonst an einer neuen Anlage echte Ausgänge schaltet, sobald DI 3 oder DI 4 verdrahtet sind):

```
 [Eingang DI 3 "Taster 3"] ──┬──► [Stromstoß "Stromstoß 1"] ──┬──► [Ausgang DO 4 "Licht 4"]
                             │                               └──► [LED U1 "Anzeige Licht 4"]
                             │
 [Eingang DI 4 "Taster 4"] ──┴──► [UND (2) "Beide Taster"] ──► [Ausschaltverz. 5 s "Nachlauf"] ──► [Ausgang DO 1 "Lüfter"]
```

- Taster 3 schaltet Licht 4 um. LED U1 leuchtet grün, solange Licht 4 an ist.
- Sind Taster 3 **und** 4 gedrückt, läuft der Lüfter, nach dem Loslassen noch 5 s weiter.

Ausprobieren: Kanalnummern an den eigenen Aufbau anpassen, dann Doppelklick auf den Tab-Reiter → Schalter **„Aktiviert“**, dann deploy. Wird das Beispiel nicht gebraucht: Tab löschen.

**Regeln und Hinweise**

- **Mehrere Bausteine auf demselben DO** (auch in verschiedenen Tabs) werden ODER-verknüpft. Eine Verbindung „Eingang DI → Ausgang DO“ ohne Baustein dazwischen ist die frühere Funktion DIRECT.
- **Analogausgänge**: Pro AO nur einen Baustein verwenden (bei mehreren gilt der größte Rohwert). Werte kommen z. B. von einem `inject`, einem Dashboard-Schieberegler (`ui-slider`) oder einem `function`-Node.
- **Gatter** unterscheiden ihre Eingänge über `msg.topic`, also den Namen des vorgeschalteten Bausteins. Ohne Namen wird die Node-ID verwendet. Zwei Bausteine mit **gleichem Namen** an einem Gatter zählen als **ein** Eingang. Die Einstellung „Eingänge“ muss der Zahl der angeschlossenen Drähte entsprechen.
- Bausteine senden **nur bei Änderung**.
- **Startschutz:** Der erste Wert eines **Eingang DI** nach dem Start ist als Startwert gekennzeichnet (`msg.init = true`) und gilt bei Stromstoß und Treppenlicht nicht als Flanke. Ein beim Einschalten gedrückter Taster schaltet also nicht um. Verknüpfungen reichen die Kennung weiter. Nachrichten von `inject`, `ui-button` usw. tragen sie nicht und lösen **sofort beim ersten Klick** aus.
- **Sicherheit bleibt zentral:** Ohne gültige Eingangsdaten (> 500 ms alt, Gateway offline) schaltet der Zyklus **alle** Ausgänge ab, auch die der grafischen Logik. Fällt Node-RED aus, greift der Watchdog des Gateways (2 s).
- Prüfung: Kanalnummern außerhalb der Kanalzahlen im Node „Hardware“ zeigt der Baustein rot an („DO 9 existiert nicht“). Ein solcher Ausgang wird ignoriert.
- Persistenz: Der Zustand von **Stromstoß**-Bausteinen wird im Speicher `persist` abgelegt (Schlüssel = Node-ID). Wird ein Baustein gelöscht und neu angelegt, beginnt er mit AUS. Treppenlicht und Verzögerungen laufen nach einem Neustart nicht weiter.
- Andere Node-RED-Nodes (z. B. `switch`, `change`, `function`, `inject` mit Zeitplan) lassen sich dazwischenschalten. Wichtig ist nur, dass beim **Ausgang DO** `payload` `true/false` ankommt.
- Die grafische Logik ist **Teil des Flows** (`flows.json`). Die Sicherung nach 13.1 erfasst sie mit. `install-nodered.sh` überschreibt `flows.json` mit der Fassung aus `pfc-install` (die alte wird als `.bak-<Datum>` gesichert). **Eigene grafische Logik vorher sichern** und danach im Editor importieren.

**Paket ändern oder neu bauen (Rechner)**: Quellcode `node-red-pfc-logik/pfc-logik.js` (Verhalten) und `pfc-logik.html` (Editor, Hilfe), für EGSE PUS `pus-egse.js`, `pus-egse.html` und `pus.js` (Kodierung). Version in `package.json` erhöhen, dann:

```bash
./build.sh palette
```

Danach nur das Paket auf dem PFC austauschen, wie in 13.4 „Nur die Palette aktualisieren“ beschrieben. **Nicht** `install-nodered.sh` verwenden, wenn im Editor eigene Logik existiert: das Skript ersetzt `flows.json`.

**Flows neu erzeugen (Rechner)**, nach Änderungen an den Function-Nodes oder Templates in `flow-src/src/`:

```bash
./build.sh flows
```

### 11.2 Anwender-LEDs U1–U6

Die sechs zweifarbigen LEDs **U1–U6** auf der Front des PFC300 lassen sich aus Node-RED schalten: grün, rot, gelb (beide Farben) oder blinkend. Die System-LEDs (SYS, RUN, IO, MS, NS, TRM) bleiben der Firmware vorbehalten.

**Wie es funktioniert:** Die LEDs sind unter Linux als `/sys/class/leds/pca955x:u1-green`, `…u1-red` usw. erreichbar. Am Gerät geprüft (FW 32): kein WAGO-Dienst belegt sie, Trigger `none`, Blinken über `timer` verfügbar. Node-RED darf als normaler Container dort nicht schreiben. Das übernimmt der kleine **LED-Dienst `pfc-led`**: ein eigener, privilegierter Container mit dem schon vorhandenen Image `kbus-mosquitto:arm64` und dem Skript [`pfc-install/led-dienst.sh`](pfc-install/led-dienst.sh).

```
Baustein "LED U1–U6" → global.ledReq → Node "LEDs U1–U6 senden" (MQTT-Adapter)
   → MQTT pfc/led/u<n>/set → Container pfc-led → /sys/class/leds/pca955x:u<n>-green|red
```

**Installation (PFC)**, einmalig nach `install-gateway.sh`. Vorher den Ordner `pfc-install` neu kopieren (7.1):

```bash
cd /root/pfc-install && sh install-led.sh
```

Handtest **(PFC)**: U2 blinkt grün. Läuft Node-RED, bleibt das so, solange kein Baustein U2 nutzt (der Beispiel-Tab nutzt nur U1). Läuft Node-RED nicht, geht U2 nach 5 s wieder aus (sicherer Zustand).

```bash
mosquitto_pub -t pfc/led/u2/set -m gruen:blink
```

Zurück auf aus:

```bash
mosquitto_pub -t pfc/led/u2/set -m aus
```

**MQTT-Befehle** (`pfc/led/u1/set` … `pfc/led/u6/set`, ohne retain):

| Payload | Wirkung |
|---|---|
| `aus` | aus |
| `gruen`, `rot`, `gelb` | Dauerlicht |
| `gruen:blink`, `rot:blink`, `gelb:blink` | Blinken, 500 ms an / 500 ms aus |
| `rot:blink:200` | Blinken mit eigener Zeit (ms je Ein- und Auszeit) |

**Baustein „LED U1–U6“:** LED wählen, Farbe und Blinken getrennt für EIN und AUS einstellen. Beispiel: bei EIN grün, bei AUS rot blinkend. Eingang `true/false` von jedem anderen Baustein. Ein Textbefehl aus der Tabelle oben wird direkt übernommen.

**Verhalten bei Störungen:**
- Node-RED sendet den Zustand bei Änderung und alle 5 s. Kommt 5 s lang **kein Lebenszeichen** von Node-RED (weder LED-Befehle noch Ausgangsdaten), schaltet `pfc-led` alle Anwender-LEDs **aus**. Sobald Node-RED zurück ist, stellt es die LEDs binnen 5 s wieder her.
- Die LEDs zeigen den Zustand der Logik und laufen auch bei gestörten KBUS-Daten weiter. So eignet sich eine LED auch als Störmeldung, z. B. **Eingang DI** → **NICHT** → LED rot.
- Pro LED nur **einen** Baustein verwenden.

Lokal mit nachgebildeten LED-Dateien getestet: Dauerlicht, gelb blinkend, Abschaltung nach 5 s ohne Node-RED, Wiederherstellung. **Am PFC300 (FW 32) am 2026-12-02 geprüft:** Handtest U2 grün blinkend ✔. Beispiel-Tab: Taster 3 → Stromstoß → DO 4 und LED U1 grün ✔ (am Gerät gesehen). Die Abschaltung nach 5 s ohne Node-RED ist am Gerät noch nicht geprüft.

### 11.3 Manuell auslösen und Schaltflächen

**Im Editor (zum Testen):** Node **`inject`** (Palette „Allgemein“, ganz oben).

1. `inject` auf die Fläche ziehen, Doppelklick:
   - **msg.payload**: Typ **boolean**, Wert `true`
   - **msg.topic**: ein Name, z. B. `Test` (nötig, wenn das Signal an UND/ODER geht)
2. Mit dem Eingang des Bausteins verbinden, **Übernahme (deploy)**.
3. **Auf das Kästchen links am `inject`-Node klicken.** Das sendet die Nachricht.

Für einen **Tastendruck** (EIN und kurz danach AUS):

```
[inject true] ──► [trigger: sende true, warte 200 ms, sende false] ──► [Stromstoß / Treppenlicht / UND …]
```

Der Node `trigger` steht in der Palette „Funktion“: „Sende“ `true` (boolean), „dann warte“ 200 Millisekunden, „dann sende“ `false` (boolean). Für Dauersignale stattdessen zwei `inject`-Nodes nehmen, einen mit `true` und einen mit `false`.

**Im Dashboard (dauerhafte Bedienelemente):** aus der Palette „dashboard 2“:
- **`ui-button`**: Taster. Bei „Payload“ boolean `true` einstellen und dahinter wie oben einen `trigger` für das Zurücksetzen.
- **`ui-switch`**: Schalter, sendet `true`/`false`.
- **`ui-slider`**: Schieberegler, z. B. für einen **Ausgang AO** (Sollwert in V oder mA).

Jedes Element braucht eine **Gruppe** auf einer Dashboard-Seite, z. B. eine neue Seite „Bedienung“ (im Element bei „Group“ → „Add new ui-group“). Es erscheint dann unter `http://PFC_IP:1880/dashboard/…`.

Lokal getestet (Paket 1.3.0): erster `inject`-Klick → Stromstoß schaltet EIN, zweiter → AUS. Start mit gedrücktem Taster → kein Umschalten, nächster Tastendruck schaltet. Paket 1.4.0 (2026-12-03): **Eingang AI** mit Signalart Temperatur meldet bei Widerstandsfühler-Modulen (750-450/-451/-461/-464, erkannt über die Modulliste) ab 850,0 °C „Fühler fehlt / Drahtbruch“ und gibt `null` aus; Thermoelement-Module (750-498) und Betrieb ohne Modulliste unverändert (lokal mit Node 22 geprüft). Am PFC300 eingespielt (2026-12-03, nur Paket getauscht, eigene Flows erhalten) und mit einem vorübergehenden Test-Tab geprüft: AI 7 (750-450, offen) → `null`, AI 11 (750-451, offen) → `null`, AI 19 (750-498, 32767) → `null`, AI 1 (750-471) → 0. Paket 1.5.0 (2026-12-03): neue Signalart **Widerstand in Ω** (Pt100-Kennlinie zurückgerechnet); lokal geprüft: 0 °C → 100,00 Ω, 100 °C → 138,51 Ω, 655,7 °C → 331,44 Ω, −200 °C → 18,52 Ω, 849,9 °C → 390,45 Ω, offen (850,0 °C) und 32767 → `null`. Die Seite „Module“ zeigt bei 750-450/-451 zusätzlich den Widerstand (am PFC300: AI 1 655,7 °C ≙ 331,44 Ω).

### 11.4 Zusätzliche Node-RED-Pakete installieren

Weitere Nodes aus der Node-RED-Bibliothek, z. B. `node-red-node-random`, lassen sich wie auf jedem Node-RED nachinstallieren. Sie landen in `/home/nodered/data` und überstehen damit Neustarts und das erneute Erzeugen des Containers. Der PFC braucht dafür Internet und eine richtige Uhrzeit (5.3, 5.6).

**Weg 1: im Editor (empfohlen)**

1. Editor `http://PFC_IP:1880` → Menü ☰ (oben rechts) → **Palette verwalten**.
2. Reiter **Installation** → Paketname suchen, z. B. `node-red-node-random`.
3. **Installieren** → Bestätigen. Die neuen Nodes erscheinen sofort in der Palette, ein Neustart ist meist nicht nötig.
4. Entfernen oder aktualisieren im Reiter **Paletten** (installierte Pakete).

**Weg 2: per SSH (PFC)**

```bash
docker exec nodered npm install --no-audit --no-fund --prefix /data node-red-node-random
```

```bash
docker restart nodered
```

Eine bestimmte Version mit `node-red-node-random@0.4.1` usw. Entfernen mit `npm uninstall` statt `npm install`, danach ebenfalls `docker restart nodered`.

**Weg 3: ohne Internet am PFC (Rechner → PFC)**

**(Rechner)** Paket als Datei holen:

```bash
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v $PWD:/w -w /w node:22-alpine npm pack node-red-node-random
```

Die erzeugte `.tgz` per `scp` nach `/home/nodered/data/` kopieren und **(PFC)** installieren (Dateinamen anpassen):

```bash
cd /home/nodered/data && chown 1000:1000 node-red-node-random-*.tgz && docker exec nodered npm install --prefix /data /data/node-red-node-random-0.4.1.tgz && docker restart nodered
```

Das geht nur bei Paketen ohne weitere Abhängigkeiten aus dem Internet. Sonst den PFC vorübergehend ans Internet bringen.

**Hinweise**
- Installierte Pakete stehen in `/home/nodered/data/package.json`. Die SSH-Sicherung (13.1) enthält diese Datei. Auf einem neuen PFC stellt `docker exec nodered npm install --prefix /data` danach alle Pakete wieder her (Internet nötig).
- `install-nodered.sh` installiert nur Dashboard und Logikbausteine nach, **zusätzliche Pakete bleiben erhalten**. Aber: Es ersetzt `flows.json`, siehe 13.4.
- Der PFC300 ist **arm64**. Reine JavaScript-Pakete laufen immer. Pakete mit nativem Code (z. B. `serialport`, Datenbanktreiber) brauchen fertige arm64-Binärdateien oder Build-Werkzeuge im Container. Bei Fehlern beim Installieren das Log ansehen (`docker logs nodered`) und ein reines JavaScript-Paket wählen.
- Neue Nodes arbeiten mit den PFC-Bausteinen zusammen, solange sie `msg.payload` `true/false` bzw. Zahlen liefern. Beispiel: `random` (Zufallszahl 0–10) → **Ausgang AO** (Signalart 0…10 V).
- Pakete nur aus vertrauenswürdigen Quellen. Node-RED-Nodes laufen mit vollen Rechten im Container.

### 11.5 EGSE-Schnittstelle PUS-C (Baustein „EGSE PUS“)

Palette **EGSE**, Baustein **EGSE PUS** (ab Paket 1.6.0, aktuell 1.6.2). Übersicht mit Grafiken (Aufbau, Ablauf eines Kommandos, Paketaufbau): [`docs/pus-egse.html`](docs/pus-egse.html). Er macht den PFC zu einem EGSE-Teilnehmer nach **PUS-C (ECSS-E-ST-70-41C)**: Telekommandos der Leitstelle lösen Ereignisse im Schaltbild aus, die Werte angeschlossener Blöcke gehen regelmäßig als Housekeeping-Telemetrie zurück.

- **Übertragung:** TCP-Server (Port einstellbar, Standard 10025), CCSDS-Space-Packets direkt hintereinander. Port in der PFC-Firewall freigeben (WBM → Firewall), falls nötig.
- **Einstellungen im Editor:** APID, Ziel-ID der TM, CRC (CRC-16-CCITT) ein/aus, Bordzeit (CUC, Epoche 1958/2000/1970, Bytes grob/fein), Größe von Funktions-ID und Struktur-ID, Housekeeping-Struktur-ID und -Takt.
- **Kommandoliste:** je Zeile Name, Service/Subservice (bei 8,1 zusätzlich die Funktions-ID) und Parameter (`name:typ`, z. B. `kanal:uint8, wert:float32`). **Nur** diese Kommandos lösen etwas aus, jedes an seinem **eigenen Ausgang** (`msg.topic` = Name, `msg.payload` = Parameter). Alles andere lehnt der Baustein mit 1,2 und Fehlercode ab. Ab Paket 1.6.1 wandern die Verbindungen beim Löschen, Verschieben oder Hinzufügen von Kommandos mit (vorher wurde beim Löschen immer der letzte Ausgang entfernt), und bei 8,1 ist die Funktions-ID Pflicht.
- **Ausführungsende:** sofort (1,7) oder erst, wenn am Eingang eine Rückmeldung eintrifft (Topic und Wert einstellbar, z. B. `Rückmeldung` = `true` vom Eingang DI). Ohne Rückmeldung innerhalb des Zeitlimits: 1,8.
- **Housekeeping 3,25:** Parameterliste mit Typ und Startwert. Periodisch nur, wenn **„beim Start ein“** angehakt ist oder die Leitstelle 3,5 sendet. Die Werte kommen über den Eingang, `msg.topic` = Parametername, bei Bausteinen der Palette also der **Name des Blocks**. Eingebaut: 3,5/3,6 (periodisch ein/aus), 3,27 (einmalig), 17,1 (Verbindungstest), 5,1–5,4 (Ereignisse über `msg.pusEvent`).
- **Fehlercodes** in 1,2/1,4/1,8: 1 Paketkopf · 2 APID · 3 Länge · 4 CRC · 5 PUS-Version · 6 Service · 7 Funktions-ID · 8 Parameter · 9 läuft noch · 10 Zeitlimit · 11 abgelehnt. Vollständige Beschreibung: Hilfe des Bausteins im Editor.

Beispiel: Kommando „Relais EIN“ (8,1, FID 10, Ende bei `Rückmeldung` = `true`) → Ausgang an **Ausgang DO**; **Eingang DI** „Rückmeldung“ an den Eingang des EGSE-Bausteins und in die Housekeeping-Liste. Die Leitstelle sieht 1,1 → 1,3 → (Relais schaltet, Rückmeldung kommt) → 1,7 und den Zustand im nächsten 3,25.

Getestet (2026-12-04, lokal, Node-RED 4.1.18 mit simulierter Leitstelle über TCP): CRC-Prüfwert, Verifikation 1,1/1,3/1,7 mit und ohne Quittungs-Kennungen, Warten auf Rückmeldung und Zeitlimit (1,8 Code 10), zweites Kommando während der Ausführung (1,4 Code 9), Ablehnung von unbekannter FID, unbekanntem Service, falscher Länge, CRC-Fehler und fremdem APID, 3,5/3,6/3,27, 17,1, Ereignis 5,3, über zwei TCP-Blöcke geteilte Pakete, Editor (Kommandoliste, Ausgänge, Prüfung der Eingaben). **Nicht** gegen eine echte Leitstelle bzw. deren Datenbasis (MIB) geprüft.

**Beispiel und Test vom Laptop**

- **Beispiel-Flow** `examples/egse-beispiel.json` (Tab „EGSE Beispiel“, Port 10025, APID 100): im Editor ☰ → Import → Datei. Enthält sechs Kommandos (8,1 FID 1 **LED U6 setzen** mit `farbe:uint8` 0 aus/1 grün/2 rot/3 gelb und `blinken:bool`; FID 2 **Sollwert melden** `wert:float32`; FID 3 **Test mit Rückmeldung**, Ende 1 s später über den Eingang; FID 4/5 **DO 2 EIN/AUS**, Ende erst, wenn die Rückmeldung des Gateways (`kbus/do/all`) den Zustand an DO 2 zeigt, sonst nach 3 s 1,8; FID 6 **AO 2 setzen** `spannung:float32` 0–10 V, Ende, wenn `kbus/ao/all` den Wert an AO 2 zeigt, Werte außerhalb 0–10 V werden nicht ausgegeben und enden mit 1,8), Housekeeping jede Sekunde (Widerstand AI1, Taster DI1, Sollwert, LED U6, DO 2, AO 2 als Istwert in V) und Ereignisse 5,3/5,1, wenn AI 1 über/unter 350 Ω geht. Schaltet die Front-LED U6, den Ausgang **DO 2** und den Analogausgang **AO 2** (750-597, 0–10 V): vor dem Import prüfen, ob DO 2 und AO 2 frei sind, sonst im Block „DO 2 (PUS)“ einen anderen Kanal wählen (Rückmeldung: `gw.do[Kanal − 1]` im Block „Rückmeldung DO 2“).
- **PUS-Konsole** `tools/pus-konsole/pus_konsole.py`: kleine Test-Leitstelle mit Bedienoberfläche im Browser, nur Python 3. Liest Kommandoliste, APID, CRC, Zeitformat und Housekeeping-Struktur direkt aus dem Flow des PFC (Node-RED-Admin-API), verbindet sich per TCP mit dem Baustein, sendet TCs mit wählbaren Quittungs-Kennungen und zeigt Verifikationsberichte (mit Fehlertext), Housekeeping-Werte und Ereignisse an.

  ```bash
  python3 tools/pus-konsole/pus_konsole.py --pfc PFC_IP
  ```

  Im Wurzelordner des Repositorys starten (sonst den Pfad anpassen), dann im Browser `http://127.0.0.1:8765` öffnen, beenden mit Strg+C. Je Kommando ein Kasten mit Eingabefeldern für die Parameter und **Senden**; dazu die eingebauten Services (17,1, 3,27, 3,5, 3,6) und ein freies TC (Service, Subservice, Daten als Hex) zum Testen von Ablehnungen. Nach Änderungen am Baustein „Konfiguration neu vom PFC laden“. Mehrere EGSE-Bausteine: `--port` wählt den Baustein.

Getestet am PFC300 (2026-12-04, Beispiel-Flow, Konsole auf dem Laptop): Housekeeping jede Sekunde mit Widerstand AI1 = 331,4 Ω, „Sollwert melden“ 12,5 → 1,1/1,3/1,7 und Sollwert 12,5 im nächsten 3,25, „Test mit Rückmeldung“ → 1,7 nach 1,0 s, FID 99 → 1,2 Code 7, 17,1 → 17,2, „LED U6 setzen“ rot blinkend → LED-Dienst erhält `rot:blink:400`, danach `aus`. „DO 2 EIN“/„DO 2 AUS“: 1,1 und 1,3 nach 6 ms, 1,7 nach 0,23 s (Rückmeldung des Gateways), DO 2 danach wieder aus. „AO 2 setzen“ 5,0 V → 1,7 nach 0,9 s, Rückmeldung 16384 roh = 5,000 V; 12,0 V → nicht ausgegeben, 1,8 Code 10 nach 3 s, AO 2 bleibt 5,0 V; 0,0 V → 1,7 nach 0,19 s.

---

## 12. Abnahmetests

Alle Tests wurden am 2026-12-02 an einem PFC300 mit FW 32 erfolgreich durchgeführt.

### 12.1 Mitschnitt vom Arbeitsrechner

**(Rechner)** In einem eigenen Terminal laufen lassen, beenden mit Strg+C:

```bash
docker run --rm -it --network host eclipse-mosquitto:2.0.20 mosquitto_sub -h PFC_IP -v -t 'kbus/di/+' -t 'kbus/do/+' -t kbus/watchdog -t kbus/status
```

### 12.2 Funktionstest

1. Im Editor **Eingang DI** (DI 1) direkt mit **Ausgang DO** (DO 1) verbinden, deploy.
2. An DI 1 das passende Signal anlegen (beim 750-414: 5 V). DO 1 folgt dem Eingang.

Ohne Verdrahtung lässt sich der Eingang **für Node-RED** simulieren **(Rechner)**:

```bash
docker run --rm --network host eclipse-mosquitto:2.0.20 mosquitto_pub -h PFC_IP -t kbus/di/1 -m true
```

```bash
docker run --rm --network host eclipse-mosquitto:2.0.20 mosquitto_pub -h PFC_IP -t kbus/di/1 -m false
```

Die Simulation ändert nur, was Node-RED sieht, nicht den echten Eingang. Der Ausgang schaltet dagegen wirklich. Deshalb nur verwenden, wenn an den Ausgängen nichts Gefährliches hängt.

3. **Stromstoß** dazwischenschalten (drei Pulse: an, aus, an) und **Treppenlicht** mit 5 s Laufzeit (Ausgang 5 s an) auf dieselbe Weise.

Ergebnis 2026-12-02:
- direkt ✔, Stromstoß ✔, Treppenlicht 5 s: an 14:48:51, aus 14:48:56 ✔
- Mit den Bausteinen bestätigt: Taster 3 → Stromstoß → DO 4 und LED U1 ✔ (11.2).

### 12.3 Watchdog-Test

Einen Ausgang über die Logik einschalten, dann **(PFC)**:

```bash
docker stop nodered; sleep 8; docker start nodered
```

Erwartet:
- DO geht etwa 2 s nach dem Stopp aus (`kbus/watchdog expired`).
- Nach dem Start ist Node-RED nach etwa 20 s wieder da, und der Ausgang folgt wieder der Logik.

Ergebnis 2026-12-02: letztes Schreiben 14:49:19, DO aus 14:49:21 ✔. Nach dem Start Stromstoß-Zustand wiederhergestellt ✔.

### 12.4 Neustart-Test

Einen **Stromstoß** einschalten, **mindestens 5 s warten** (Speicherintervall), dann **(PFC)**:

```bash
reboot
```

Erwartet:
- Nach etwa 50 s ist das Gateway „online“, alle Ausgänge sind zunächst 0.
- Rund 15 s später setzt Node-RED die Ausgänge wieder.
- Flows, Modul-Referenz und Stromstoß-Zustände sind erhalten.

Ergebnis 2026-12-02: ✔ (Konfiguration erhalten, Stromstoß-Ausgang wieder an, Uhrzeit korrekt).

Bis etwa 1 min nach dem Einschalten sind **alle Ausgänge aus**. Ein Treppenlicht, das beim Ausschalten lief, läuft nicht weiter.

---

## 13. Sicherung, Wiederherstellung, Betrieb

### 13.1 Sicherung

**Ohne SSH (Rechner)**, über die Node-RED-Schnittstelle. Das sichert den Flow mit der ganzen Logik und die Modul-Referenz samt Notizen in einen Ordner `backup-pfc/<Datum>` (steht in `.gitignore`, Sicherungen gehören nicht in ein öffentliches Repository):

```bash
B=backup-pfc/$(date +%Y-%m-%d_%H%M); mkdir -p $B && curl -sf http://PFC_IP:1880/flows -o $B/flows.json && curl -sf http://PFC_IP:1880/context/flow/t_module -o $B/context-module.json && echo $B
```

Die Stromstoß-Zustände liegen im Kontext der einzelnen Bausteine und sind nur in der SSH-Sicherung enthalten.

**Vollständig mit SSH (Rechner)**: `settings.js`, `package.json` (installierte Pakete), alle Kontextdateien (Stromstoß-Zustände, Modul-Referenz), Gateway-Einstellungen, LED-Dienst. `$B` stammt aus dem vorigen Befehl, sonst den Ordner ausschreiben:

```bash
ssh root@PFC_IP "tar czf - /home/nodered/data/settings.js /home/nodered/data/package.json /home/nodered/data/flows.json /home/nodered/data/context /home/kbus-gateway /home/pfc-led" > $B/pfc-dateien.tar.gz
```

**Vor jedem Firmware-Update sichern.** Ob `/home` ein Update übersteht, ist nicht geprüft.

### 13.2 Wiederherstellung auf einem neuen PFC

Abschnitte 3–7, 9, 10 und bei Bedarf 11.2 (LED-Dienst) durchlaufen. Dann die gesicherten Dateien zurückspielen **(Rechner)**, im Sicherungsordner:

```bash
ssh root@PFC_IP "docker stop nodered && tar xzf - -C /" < pfc-dateien.tar.gz
```

```bash
ssh root@PFC_IP "chown -R 1000:1000 /home/nodered/data && docker start nodered && docker restart kbus-gateway"
```

Läuft der LED-Dienst, zusätzlich `docker restart pfc-led`. Danach auf `http://PFC_IP:1880/dashboard/module` prüfen, ob die Module der Referenz entsprechen.

Ohne `pfc-dateien.tar.gz`: im Editor ☰ → Importieren → gesicherte `flows.json`, dann Deploy. Stromstoß-Zustände und Modul-Referenz sind dann leer.

### 13.3 Täglicher Betrieb: nützliche Befehle (PFC)

| Zweck | Befehl |
|---|---|
| Container-Status | `docker ps -a --format '{{.Names}}: {{.Status}}'` |
| KBUS-Statistik | `mosquitto_sub -t kbus/bus/statistics -C 1` |
| Gateway-Log | `docker logs --tail 50 kbus-gateway` |
| Node-RED-Log | `docker logs --tail 50 nodered` |
| Speicher/CPU der Container | `docker stats --no-stream` |
| Node-RED neu starten | `docker restart nodered` |
| Gateway neu starten (Ausgänge kurz 0) | `docker restart kbus-gateway` |

### 13.4 Aktualisieren

- **Node-RED:** Image-Tag in `install-nodered.sh` ändern (`IMG=`) und das Skript erneut ausführen. `flows.json` wird dabei überschrieben, die alte als `.bak-<Datum>` gesichert. Vorher sichern (13.1), danach den gesicherten Flow ggf. zurückspielen. Kontext und `settings.js` bleiben erhalten.
- **Flow aktualisieren, ohne eigene Änderungen zu verlieren:** `install-nodered.sh` ersetzt `flows.json` komplett. Wurden im Editor eigene Nodes ergänzt, stattdessen nur die geänderten Nodes übernehmen: im Editor Menü ☰ → **Import** → neue `flows.json` → bei „Nodes existieren bereits“ **Ersetzen** wählen → deploy. Danach im Menü ☰ → **Deploy-Optionen → Flows neu starten**, damit die Modulliste neu eingelesen wird. So am 2026-12-02 für die Modulseite gemacht, über die Node-RED-Schnittstelle: Abgleich des laufenden Flows mit der neuen Fassung, nur Code-Nodes ersetzt, eigene Nodes erhalten, danach „reload“.
- **Nur die Palette aktualisieren** (`node-red-pfc-logik`, eigene Flows bleiben unverändert). **(Rechner)** nach `./build.sh palette`:

  ```bash
  scp pfc-install/node-red-pfc-logik-1.6.2.tgz root@PFC_IP:/home/nodered/data/
  ```

  ```bash
  ssh root@PFC_IP "chown 1000:1000 /home/nodered/data/node-red-pfc-logik-1.6.2.tgz && docker exec nodered npm install --no-audit --no-fund --prefix /data /data/node-red-pfc-logik-1.6.2.tgz && docker restart nodered"
  ```

  Prüfen: Editor → ☰ → Palette verwalten → `node-red-pfc-logik` zeigt die neue Version. Die alte `.tgz` in `/home/nodered/data/` kann gelöscht werden. Die Bausteine behalten ihre Einstellungen, Stromstoß-Zustände bleiben erhalten.
- **Gateway:** `GW_COMMIT` in `build-images.sh` ändern, bauen (Abschnitt 6), kopieren, `WATCHDOG=2 sh install-gateway.sh` (mit `REG_WRITE=1`, wenn die Signalart des 750-471 schreibbar sein soll). Die Patches aus `pfc-install/patches/` spielt der Build automatisch ein. Passt ein Patch nicht zum neuen Commit, bricht der Build mit einer Meldung von `git apply` ab: dann den Patch anpassen. Ändert sich die Version, `VERSION` in `install-gateway.sh` angleichen.
- **Firmware des PFC:** vorher sichern. Danach DAL-Version prüfen (6.3), Runtime = None prüfen (5.5), `docker ps` prüfen. Bei geänderter DAL-Version das Gateway neu bauen.

### 13.5 Zurück zu CODESYS (falls nötig)

**(PFC)**

```bash
docker stop kbus-gateway nodered
```

```bash
docker update --restart no kbus-gateway nodered
```

Danach im WBM die Runtime auf **CODESYS V3** stellen und neu starten. Rückweg: Runtime **None**, neu starten, dann:

```bash
docker update --restart unless-stopped kbus-gateway nodered && docker start kbus-gateway nodered
```

Es darf nie gleichzeitig CODESYS (mit KBUS) und das Gateway laufen.

---

## 14. Grenzen und Weiterweg

**Festlegung:** Die Node-RED-Lösung bleibt in Betrieb, solange keine der folgenden Grenzen erreicht wird. Wird eine erreicht, zuerst die Maßnahmen „innerhalb der Lösung“ prüfen, erst danach den Weg wechseln.

### 14.1 Grenzen erkennen

| Grenze | Woran man es merkt | Wo nachsehen |
|---|---|---|
| **Reaktionszeit** | Ein Taster wirkt merklich verzögert. Gebraucht wird z. B. < 100 ms garantiert. | Logik-Takt 100 ms, Gesamtreaktion typisch 30–150 ms, nicht deterministisch |
| **KBUS-Zeitverhalten** | `overruns` steigt, `maxCycleDuration` nahe Zykluszeit oder 40 ms | `kbus/bus/statistics` (13.3) |
| **Fehlende Modulunterstützung** | Module ohne Kanäle (8.4), Zähler, serielle Module, Energiemessung nötig | `kbus/modules` |
| **Funktionsumfang** | Gewünschte Funktionen (Zeitschaltuhr, Regler, Ablaufketten) gibt es nicht als Baustein, Flows werden unübersichtlich | Logik-Tabs im Editor |
| **Last** | Node-RED-CPU dauerhaft hoch, Dashboard träge, Speicher knapp | `docker stats --no-stream` |
| **Firmware-Update** | Gateway startet nach FW-Update nicht mehr (`opening the KBUS device failed`, Bibliotheksfehler) | `docker logs kbus-gateway` |
| **Gewährleistung/Support** | Produktivbetrieb verlangt herstellerunterstützte Lösung, Abnahme oder Zertifizierung | – |
| **Sicherheitsfunktionen** | Not-Halt, Personenschutz, SIL/PL | **nie** mit dieser Lösung, auch nicht mit CODESYS-Standardlogik |

### 14.2 Maßnahmen innerhalb der Lösung (zuerst)

| Problem | Maßnahme |
|---|---|
| Reaktionszeit | Takt im Inject „Takt 100 ms“ auf 50 ms senken. Im Gateway `MQTT_PUBLISH_MS` (Standard 20 ms) per `-e` in `install-gateway.sh` senken. KBUS-Zyklus 10 ms, wenn die Statistik es erlaubt. |
| KBUS-Overruns | Zykluszeit erhöhen (bis 40 ms), Module reduzieren. Nicht genutzte komplexe Module entfernen. |
| Neue Funktionsart | Erst Node-RED-Bibliothek prüfen (11.4), z. B. Zeitschaltuhren wie `node-red-contrib-cron-plus`. Sonst einen Baustein in `node-red-pfc-logik/pfc-logik.js` (Verhalten) und `pfc-logik.html` (Editor) ergänzen und das Paket neu bauen (11.1). |
| Komplexe Module | Rohdaten über `kbus/module/<pos>/…` (Gateway-Handbuch, Abschnitt 4) |
| Last | Takt der Seite „Module“ (Inject „Takt 1 s“) verlängern, weniger offene Dashboard-Clients |
| Sicherheit im Netz | `adminAuth` für den Editor ([`settings-ergaenzung.js`](settings-ergaenzung.js)), Login für Mosquitto (Gateway-Handbuch, Abschnitt 2.2). Der TCP-Port des Bausteins EGSE PUS hat keine Anmeldung: nur im EGSE-Netz erreichbar machen bzw. in der PFC-Firewall auf die Leitstelle beschränken. |

### 14.3 Wege, wenn die Grenze bleibt

Die Funktionsarten (Stromstoß, Treppenlicht, Thermostat, direkt) gibt es in allen Wegen. Die Logik ist in Node-RED als Bausteine im Flow gespeichert und muss bei einem Wechsel zu CODESYS dort nachgebaut werden.

**Weg 1: `kbusmodbusslave` aus WAGO-Quellcode** (bleibt ohne CODESYS)
- Wann: Das Gateway macht nach einem FW-Update Probleme oder wird nicht mehr gepflegt, und es soll ein WAGO-eigener Baustein sein.
- Was: WAGOs Modbus-Server (verhält sich wie Koppler 750-352, mit Modbus-Watchdog) aus [`WAGO/pfc-howtos/HowTo_AddKbusModbusSlave`](https://github.com/WAGO/pfc-howtos/tree/main/HowTo_AddKbusModbusSlave) mit dem `pfc300-firmware-sdk` für arm64 bauen.
- Aufwand: vollständiger PTXdist-Build des SDK (Stunden), Regel anpassen (`LIBMODBUS` → `LIBMODBUS_TGLX`). 64-Bit-Tauglichkeit des Codes ist unbelegt.
- Node-RED: Der Flow hat dafür bereits einen **Modbus-Adapter** (in der Gesamtfassung `pfc-install/flows-modbus.json` aus `./build.sh flows`, Tab „I/O-Adapter Modbus TCP“). Tab aktivieren, MQTT-Tab deaktivieren, `node-red-contrib-modbus@5.62.1` installieren.

**Weg 2: CODESYS nur als I/O-Treiber, Logik bleibt in Node-RED**
- Wann: Das KBUS-Zeitverhalten oder die Modulunterstützung reicht nicht (komplexe Module, viele Module), die Logik soll aber in Node-RED bleiben.
- Was: minimales CODESYS-Projekt: KBUS einlesen (Gerätebaum → **Geräte suchen**), E/A auf einen ModbusTCP-Slave abbilden, keine Logik. Node-RED über den Modbus-Adapter.
- Voraussetzung: CODESYS 3.5 (läuft unter Windows) mit **Gerätebeschreibung passend zur Firmware des PFC**.

**Weg 3: Komplett CODESYS**
- Wann: Echtzeit oder deterministisches Verhalten gefordert, herstellerunterstützter Betrieb, komplexe Regelungen.
- Was: CODESYS-Projekt mit den Funktionsarten als Funktionsbausteine (Stromstoß, Treppenlicht, Thermostat, Grenzwert …). Node-RED kann als Bedienoberfläche bleiben (Modbus oder OPC UA).
- Umstieg: 13.5 (Container stoppen, Runtime CODESYS V3), Projekt laden, die Logik aus den Node-RED-Bausteinen dort nachbauen.

**Weg 4: Externer Modbus-TCP-Koppler 750-362**
- Wann: Die KBUS-Anbindung des PFC selbst wird zum Problem, die Lösung soll aber ohne CODESYS und ohne eigene Builds laufen.
- Was: E/A-Module an einen Koppler 750-362, verbunden mit Port X2 des PFC. Node-RED über den Modbus-Adapter, nur die IP im Modbus-Client ändern.
- Aufwand: Hardware kaufen, Module umstecken. Kein Build, offizielle WAGO-Hardware mit eigenem Watchdog.

**Entscheidungshilfe**

| Grenze | erste Wahl | zweite Wahl |
|---|---|---|
| Reaktionszeit / Echtzeit | Weg 3 | Weg 2 |
| Modulunterstützung | Weg 2 | Weg 4 |
| Gateway nach FW-Update defekt | Gateway neu bauen (6.3) | Weg 1, sonst Weg 4 |
| Support/Abnahme | Weg 3 | Weg 4 |
| Funktionsumfang | erst 14.2, dann Weg 3 | – |

---

## 15. Fehlersuche

| Symptom | Ursache | Abhilfe |
|---|---|---|
| `docker pull`: `certificate has expired or is not yet valid` | Uhr des PFC falsch | NTP (5.3), notfalls `date -s` |
| `install-gateway.sh`: „CODESYS-Runtime laeuft noch“ | Runtime nicht None. Ältere Fassungen des Skripts meldeten das auch wegen `pp_codesys3` (WBM-Dienst, läuft immer) | 5.5; Skript aus dem aktuellen Repository verwenden |
| Gateway-Log: `opening the KBUS device failed` | anderer KBUS-Master aktiv (CODESYS, alter Container) | Runtime None, `docker ps -a`, andere KBUS-Container entfernen |
| Gateway-Log: Bibliotheks- oder `GLIBC`-Fehler | Firmware passt nicht zum Build | 6.3, neu bauen |
| Gateway: `KBUS: 0 modules` oder `error code` ≠ 0 | Endmodul fehlt, Modul defekt, Versorgung | Aufbau prüfen (3), PFC spannungslos neu stecken |
| `overruns` steigt | Zykluszeit zu kurz für den Aufbau | 7.4 |
| Modul ohne Kanäle | nicht unterstützt oder ohne Prozessdaten | 8.4 |
| Dashboard nicht erreichbar | Container läuft nicht, Firewall | `docker ps`, `docker logs nodered`, WBM → Firewall 1880/TCP |
| Dashboard: „I/O GESTÖRT“ | Gateway offline, Broker getrennt, Eingangsdaten > 500 ms alt | `docker ps`, `mosquitto_sub -t kbus/status -C 1`, Gateway-Log |
| Node-RED-Log: „Waiting for missing types“ | Dashboard-Paket oder Logikbausteine fehlen. **Dann startet kein einziger Flow.** | `cd /root/pfc-install && sh install-nodered.sh` erneut ausführen, oder: `cp node-red-pfc-logik-1.6.2.tgz /home/nodered/data/ && docker exec nodered npm install --prefix /data @flowfuse/node-red-dashboard@1.38.0 /data/node-red-pfc-logik-1.6.2.tgz && docker restart nodered` |
| Stromstoß-Zustand oder Modul-Referenz nach Neustart weg | Kontext `persist` nicht aktiv oder < 5 s nach Änderung abgeschaltet | `grep -n 'contextStorage: {' /home/nodered/data/settings.js`, Log „Context store : 'persist'“ |
| Ausgänge fallen alle 2 s ab | Watchdog aktiv, aber Node-RED schreibt nicht | `docker logs nodered`, Tab „I/O-Adapter MQTT“ aktiv? |
| Baustein zeigt „DI/DO/AI/AO n existiert nicht“ | Kanal gibt es im aktuellen Aufbau nicht (z. B. nach Modulumbau) | Kanalnummer im Baustein korrigieren, deploy (8.3). Seite „Module“ zeigt die vorhandenen Kanäle. |
| Seite „Module“ rot: Abweichung zur Referenz | Modul getauscht, umgesteckt, ausgefallen | Hardware prüfen (8.7). Bei gewolltem Umbau neue Referenz übernehmen. |
| Zusatzpaket lässt sich nicht installieren | kein Internet, falsche Uhrzeit, nativer Code ohne arm64-Unterstützung | 5.3, 5.6, 11.4 |
| Gateway-Log: `KBUS reports error code 4 (arg n, position n)`, danach `0 modules` und wiederholtes Einlesen | KBUS hinter Modul n unterbrochen, z. B. Modul beim Verdrahten bewegt, Endmodul lose | Module und Endmodul fest einrasten. Das Gateway liest den Bus selbst neu ein. Danach Statistik zurücksetzen (7.4). Beim Verdrahten an laufender Anlage vorher `docker stop kbus-gateway` |
| PUS-Konsole: „keine Verbindung“ | Baustein EGSE PUS nicht im Flow oder deaktiviert, anderer Port, Firewall | Editor: Status unter dem Baustein (Port, Verbindungen), `--port`, WBM → Firewall |
| Leitstelle erhält 1,2 mit Code 2 oder 4 | APID bzw. CRC-Einstellung von Leitstelle und Baustein passen nicht zusammen | APID und Haken „CRC“ im Baustein angleichen (11.5) |
| EGSE-Kommando endet mit 1,8 Code 10 | Rückmeldung (Topic/Wert) kam nicht innerhalb des Zeitlimits | Topic des Rückmelde-Blocks und Wert im Kommando prüfen, Zeitlimit erhöhen |
| `pfc-modbus-server` stürzt mit Segmentation fault ab | PFC200-32-Bit-Image passt nicht zum PFC300 | nicht verwenden (siehe README, „Warum dieser Weg“) |

---

## 16. Referenz

### Container auf dem PFC

| Name | Image | Netzwerk | Daten / Einstellungen |
|---|---|---|---|
| `kbus-gateway` | `kbus-gateway:3.5.1-reg1-arm64` | host | `/home/kbus-gateway/kbus-settings.conf` (`CYCLE_MS=20`) |
| `mosquitto` | `kbus-mosquitto:arm64` | host | `/home/mosquitto/data` |
| `pfc-led` | `kbus-mosquitto:arm64` (mit `led-dienst.sh`), privilegiert | host | `/home/pfc-led/led-dienst.sh` |
| `nodered` | `nodered/node-red:4.1.18-22` | host | `/home/nodered/data` (`flows.json`, `settings.js`, `context/`, `node_modules/`) |

### Ports

| Port | Dienst | Zugang |
|---|---|---|
| 1880/TCP | Node-RED Editor, Dashboard `/dashboard/module` (Modulübersicht mit I/O-Status) | ohne Login (siehe 14.2) |
| 1883/TCP | MQTT | ohne Login, alle Schnittstellen |
| 9001/TCP | MQTT WebSocket | nur 127.0.0.1, nur lesend |
| 10025/TCP | Baustein EGSE PUS (Port im Baustein einstellbar, nur wenn eingesetzt) | ohne Login (siehe 14.2) |
| 80/443 | WBM (WAGO) | Login |

### Wichtige MQTT-Topics

| Topic | Richtung | Inhalt |
|---|---|---|
| `kbus/status` | Gateway → | `online` / `offline` (Last Will) |
| `kbus/di/<n>`, `kbus/do/<n>`, `kbus/ai/<n>` | Gateway → | aktuelle Werte |
| `kbus/do/all/set`, `kbus/ao/all/set` | → Gateway | alle DO bzw. AO in einem Zyklus (Node-RED) |
| `kbus/do/all`, `kbus/ao/all` | Gateway → | Rückmeldung: was am Modul ausgegeben wird |
| `kbus/ai/<n>/status` | Gateway → | Statusbyte (Register 6) des AI-Kanals, Diagnose |
| `kbus/do/<n>/set` | → Gateway | einzelner DO (Handtest) |
| `kbus/modules` | Gateway → | Modulliste mit Kanälen |
| `kbus/bus/statistics` | Gateway → | Zykluszeiten, Overruns, Fehler |
| `kbus/bus/cycletime/set` | → Gateway | Zykluszeit 1–40 ms (gespeichert) |
| `kbus/bus/rescan/set` | → Gateway | KBUS neu einlesen |
| `kbus/bus/resetstatistics/set` | → Gateway | Statistik zurücksetzen |
| `kbus/watchdog` | Gateway → | `ok` / `expired` |
| `kbus/module/<pos>/reg/get` | → Gateway | ein Modulregister lesen, Antwort auf `…/reg/value` |
| `kbus/module/<pos>/reg/set` | → Gateway | nur mit `REG_WRITE=1`: Signalart 750-471 (8.5.1) |
| `pfc/led/u<1..6>/set` | → LED-Dienst | `aus`, `gruen`, `rot`, `gelb`, `…:blink[:ms]` (11.2) |

Vollständige Liste: Handbuch des Gateways, `docs/MANUAL.md` Abschnitt 3 (<https://github.com/pfcdiederick/mqtt-kbus-gateway>).

### Arbeitsrechner

| Pfad im Repository | Inhalt |
|---|---|
| `pfc-install/` | Installationsskripte; nach `./build.sh` auch Images, Palette und Flows |
| `build/` | Arbeitsordner von `build-images.sh` (Gateway-Klon, WAGO-Header, Build-Log) |
| `backup-pfc/` | eigene Sicherungen (13.1) |
| `tools/pus-konsole/` | PUS-Konsole für den Arbeitsrechner (11.5) |
