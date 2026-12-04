#!/usr/bin/env python3
"""Erzeugt examples/egse-beispiel.json: Tab "EGSE Beispiel" mit dem Baustein EGSE PUS.
   Import im Editor: Menü ☰ → Import → Datei wählen (oder per Admin-API POST /flow)."""
import json, pathlib
T = "t_egse_bsp"
def n(id, type, x, y, wires=None, **kw):
    d = {"id": id, "type": type, "z": T, "x": x, "y": y}
    if wires is not None: d["wires"] = wires
    d.update(kw); return d
LED_FN = """// PUS-Parameter farbe (0 aus, 1 grün, 2 rot, 3 gelb) und blinken -> Befehl für den Baustein LED U6
const farben = ['aus', 'gruen', 'rot', 'gelb'];
const f = farben[msg.payload.farbe] || 'aus';
const cmd = (f !== 'aus' && msg.payload.blinken) ? f + ':blink:400' : f;
return [{ payload: cmd }, { topic: 'LED U6', payload: msg.payload.farbe }];"""
EVT_FN = """// Grenzwert über/unter -> PUS-Ereignis 5,x (ID 1: Widerstand zu hoch, ID 2: wieder normal)
return { pusEvent: msg.payload ? { id: 1, severity: 3 } : { id: 2, severity: 1 } };"""
nodes = [
  {"id": T, "type": "tab", "label": "EGSE Beispiel", "disabled": False,
   "info": "Beispiel für den Baustein EGSE PUS (PUS-C über TCP, Port 10025).\n"
           "Kommandos: 8,1 FID 1 LED U6 setzen (farbe:uint8, blinken:bool), FID 2 Sollwert melden (wert:float32), "
           "FID 3 Test mit Rückmeldung (Ende nach 1 s über den Eingang), FID 4/5 DO 2 EIN/AUS (Ende, wenn die Rückmeldung des Gateways stimmt), FID 6 AO 2 setzen (spannung:float32, 0–10 V, Ende bei passender Rückmeldung).\n"
           "Housekeeping 3,25 SID 1 jede Sekunde: Widerstand AI1, Taster DI1, Sollwert, LED U6, DO 2, AO 2 (Istwert in V).\n"
           "Ereignisse: 5,3 ID 1 wenn AI 1 > 350 Ω, 5,1 ID 2 wenn wieder darunter.\n"
           "Senden vom Laptop: tools/pus-konsole (ANLEITUNG 11.5)."},
  n("egse", "pus-egse", 520, 200, [["fn_led"], ["dbg", "hk_soll"], ["dly"], ["do2_ein"], ["do2_aus"], ["ao2_chk"]],
    name="EGSE Prüfstand", port=10025, host="", apid=100, destId=0, crc=True, epoch="1958", timeCoarse=4, timeFine=2,
    fidBytes=2, sidBytes=2, hkSid=1, hkPeriod=1, hkEnabled=True, log=False,
    commands=[
      {"name": "LED U6 setzen", "st": 8, "sst": 1, "fid": 1, "params": "farbe:uint8, blinken:bool", "doneTopic": "", "doneValue": "", "timeout": 10},
      {"name": "Sollwert melden", "st": 8, "sst": 1, "fid": 2, "params": "wert:float32", "doneTopic": "", "doneValue": "", "timeout": 10},
      {"name": "Test mit Rückmeldung", "st": 8, "sst": 1, "fid": 3, "params": "", "doneTopic": "Test fertig", "doneValue": "true", "timeout": 5},
      {"name": "DO 2 EIN", "st": 8, "sst": 1, "fid": 4, "params": "", "doneTopic": "DO 2", "doneValue": "true", "timeout": 3},
      {"name": "DO 2 AUS", "st": 8, "sst": 1, "fid": 5, "params": "", "doneTopic": "DO 2", "doneValue": "false", "timeout": 3},
      {"name": "AO 2 setzen", "st": 8, "sst": 1, "fid": 6, "params": "spannung:float32", "doneTopic": "AO 2 erreicht", "doneValue": "true", "timeout": 3}],
    hk=[{"name": "Widerstand AI1", "type": "float32", "def": 0}, {"name": "Taster DI1", "type": "bool", "def": 0},
        {"name": "Sollwert", "type": "float32", "def": 0}, {"name": "LED U6", "type": "uint8", "def": 0},
        {"name": "DO 2", "type": "bool", "def": 0}, {"name": "AO 2", "type": "float32", "def": 0}],
    outputs=6),
  n("ai1", "pfc-ai", 150, 120, [["egse", "lim"]], name="Widerstand AI1", ch=1, signal="ohm", decimals="", deadband=0,
    r0=0, v0=0, r1=32767, v1=100, unit=""),
  n("di1", "pfc-di", 150, 200, [["egse"]], name="Taster DI1", ch=1),
  n("lim", "pfc-limit", 340, 80, [["fn_evt"]], name="Widerstand > 350 Ω", op="above", limit=350, hyst=5),
  n("fn_evt", "function", 520, 80, [["egse"]], name="Ereignis 5,x", func=EVT_FN, outputs=1, noerr=0, initialize="", finalize="", libs=[]),
  n("fn_led", "function", 760, 140, [["led6"], ["egse"]], name="Farbe → LED-Befehl", func=LED_FN, outputs=2, noerr=0, initialize="", finalize="", libs=[]),
  n("led6", "pfc-led", 960, 120, [], name="LED U6 (PUS)", led=6, onColor="gruen", onBlink=False, offColor="aus", offBlink=False, ms=500),
  n("hk_soll", "change", 770, 200, [["egse"]], name="Sollwert → HK",
    rules=[{"t": "set", "p": "topic", "pt": "msg", "to": "Sollwert", "tot": "str"},
           {"t": "set", "p": "payload", "pt": "msg", "to": "payload.wert", "tot": "msg"}], action="", property="", from_="", to="", reg=False),
  n("dbg", "debug", 960, 200, [], name="PUS Kommandos", active=True, tosidebar=True, console=False, tostatus=False, complete="true", targetType="full", statusVal="", statusType="auto"),
  n("dly", "delay", 760, 260, [["fertig"]], name="1 s Arbeit", pauseType="delay", timeout="1", timeoutUnits="seconds",
    rate="1", nbRateUnits="1", rateUnits="second", randomFirst="1", randomLast="5", randomUnits="seconds", drop=False, allowrate=False, outputs=1),
  n("fertig", "change", 960, 260, [["egse"]], name="Rückmeldung „Test fertig“",
    rules=[{"t": "set", "p": "topic", "pt": "msg", "to": "Test fertig", "tot": "str"},
           {"t": "set", "p": "payload", "pt": "msg", "to": "true", "tot": "bool"}], action="", property="", from_="", to="", reg=False),
]
DO_FB = """// Rückmeldung des Gateways (kbus/do/all, in global.gw.do): was am Modul wirklich ausgegeben wird.
// Alle 250 ms an den EGSE-Baustein: beendet "DO 2 EIN/AUS" (1,7), sobald der Zustand stimmt, und liefert den HK-Wert.
const gw = global.get('gw') || {};
if (!Array.isArray(gw.do) || gw.status !== 'online') return null;
return { topic: 'DO 2', payload: !!gw.do[1] };"""
nodes += [
  n("do2_ein", "change", 770, 320, [["do2"]], name="EIN", rules=[{"t": "set", "p": "payload", "pt": "msg", "to": "true", "tot": "bool"}],
    action="", property="", from_="", to="", reg=False),
  n("do2_aus", "change", 770, 360, [["do2"]], name="AUS", rules=[{"t": "set", "p": "payload", "pt": "msg", "to": "false", "tot": "bool"}],
    action="", property="", from_="", to="", reg=False),
  n("do2", "pfc-do", 960, 340, [], name="DO 2 (PUS)", ch=2),
  n("do2_tick", "inject", 150, 300, [["do2_fb"]], name="250 ms", props=[{"p": "payload"}], repeat="0.25", crontab="", once=True,
    onceDelay=1, topic="", payload="", payloadType="date"),
  n("do2_fb", "function", 340, 300, [["egse"]], name="Rückmeldung DO 2", func=DO_FB, outputs=1, noerr=0, initialize="", finalize="", libs=[]),
]
AO_CHK = """// PUS-Parameter spannung (V) prüfen: nur 0..10 V (750-597 in Werkseinstellung) wird ausgegeben.
// Außerhalb: nichts setzen -> keine Rückmeldung -> Ausführungsende 1,8 nach dem Zeitlimit.
const u = Number(msg.payload.spannung);
if (!isFinite(u) || u < 0 || u > 10) {
    node.warn('AO 2: ' + msg.payload.spannung + ' V außerhalb 0–10 V, nicht gesetzt');
    flow.set('ao2Soll', null);
    return null;
}
flow.set('ao2Soll', u);
flow.set('ao2Gemeldet', false);          // Ausführungsende für diesen Sollwert noch nicht gemeldet
return { topic: 'AO 2', payload: u };"""
AO_FB = """// Rückmeldung des Gateways (kbus/ao/all, in global.gw.ao): Rohwert am Modul, 0..10 V = 0..32767.
// Ausgang 1: "AO 2 erreicht" = true EINMAL je Sollwert, sobald der Rohwert passt (±1).
// Ausgang 2: Istwert in V für das Housekeeping.
const gw = global.get('gw') || {};
if (!Array.isArray(gw.ao) || gw.status !== 'online') return null;
let raw = gw.ao[1];
if (raw > 32767) raw -= 65536;
const ist = { topic: 'AO 2', payload: Math.round(raw * 10000 / 32767) / 1000 };
const soll = flow.get('ao2Soll');
let fertig = null;
if (typeof soll === 'number' && !flow.get('ao2Gemeldet') && Math.abs(raw - Math.round(soll * 32767 / 10)) <= 1) {
    flow.set('ao2Gemeldet', true);
    fertig = { topic: 'AO 2 erreicht', payload: true };
}
return [fertig, ist];"""
nodes += [
  n("ao2_chk", "function", 770, 420, [["ao2"]], name="Sollwert 0–10 V prüfen", func=AO_CHK, outputs=1, noerr=0, initialize="", finalize="", libs=[]),
  n("ao2", "pfc-ao", 960, 420, [], name="AO 2 (PUS)", ch=2, signal="u010", r0=0, v0=0, r1=32767, v1=10, unit=""),
  n("ao2_fb", "function", 340, 360, [["egse"], ["egse"]], name="Rückmeldung AO 2", func=AO_FB, outputs=2, noerr=0, initialize="", finalize="", libs=[]),
]
nodes = [x if x["id"] != "do2_tick" else dict(x, wires=[["do2_fb", "ao2_fb"]]) for x in nodes]
for x in nodes:      # 'from' ist in Python reserviert
    if "from_" in x: x["from"] = x.pop("from_")
out = pathlib.Path(__file__).with_name("egse-beispiel.json")
out.write_text(json.dumps(nodes, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print("geschrieben:", out, len(nodes), "Nodes")
