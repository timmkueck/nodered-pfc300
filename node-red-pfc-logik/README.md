# node-red-pfc-logik

Logikbausteine für den WAGO PFC300 mit `kbus-gateway`. Im Editor drei Paletten: **PFC300** (Eingang DI/AI, Ausgang DO/AO, LED), **Logik** (unabhängig vom PFC nutzbar) und **EGSE** (PUS-C-Schnittstelle).

`msg.init = true` kennzeichnet den Startwert eines Eingangs; Stromstoß und Treppenlicht werten ihn nicht als Flanke. Nachrichten ohne Kennung (inject, ui-button) lösen sofort aus.

| Baustein | Ein/Aus | Funktion |
|---|---|---|
| Eingang DI | – / 1 | Digitaleingang, sendet `true/false` bei Änderung |
| Eingang AI | – / 1 | Analogeingang, skaliert je Signalart (°C, Ω, V, mA, benutzerdefiniert), `null` bei Fehler |
| Ausgang DO | 1 / – | Digitalausgang |
| Ausgang AO | 1 / – | Analogausgang, Wert je Signalart → Rohwert |
| Stromstoß | 1 / 1 | steigende Flanke schaltet um, Zustand bleibt nach Neustart |
| Treppenlicht | 1 / 1 | Flanke schaltet für Laufzeit ein, nachtriggerbar |
| Thermostat | 1 / 1 | Zweipunktregler Heizen/Kühlen mit Hysterese, Eingang in °C |
| Grenzwert | 1 / 1 | Analogwert über/unter Grenzwert mit Hysterese → Signal |
| LED U1–U6 | 1 / – | Anwender-LED der PFC-Front (grün/rot/gelb, blinkend); braucht den LED-Dienst `pfc-led` |
| UND, ODER | 1 / 1 | Verknüpfung, Eingänge über `msg.topic` unterschieden |
| NICHT | 1 / 1 | Invertierung |
| Verzögerung | 1 / 1 | Ein- oder Ausschaltverzögerung |
| EGSE PUS | 1 / je Kommando 1 | PUS-C-Schnittstelle (ECSS-E-ST-70-41C) für ein EGSE: TCP-Server, Kommandoliste mit eigenem Ausgang je Kommando, Verifikation (Service 1), Housekeeping 3,25 aus den Werten am Eingang, 3,5/3,6/3,27, 17,1, Ereignisse 5,x. Palette **EGSE**, Details in der Hilfe des Bausteins und `../ANLEITUNG.md` 11.5 |

Voraussetzung ist der Flow mit Tab „PFC Zyklus“ und dem I/O-Adapter. Er stellt `global.io` und `global.hw` bereit und schreibt die in `global.doReq` und `global.aoReq` gemeldeten Ausgänge an das Gateway, inklusive sicherem Zustand. Details: `../ANLEITUNG.md`, Abschnitt 11.

Paket bauen: `npm pack` in diesem Ordner. Installieren in Node-RED: `npm install --prefix /data /data/node-red-pfc-logik-1.6.1.tgz`.
