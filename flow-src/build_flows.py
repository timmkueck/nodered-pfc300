#!/usr/bin/env python3
"""Erzeugt die Flows aus den Quelltexten in src/.

   python3 build_flows.py <gesamt.json> [<pfc.json>]    (normal über ../build.sh flows)
"""
import json, pathlib, sys

SRC = pathlib.Path(__file__).parent / "src"
OUT = pathlib.Path(sys.argv[1])  # Gesamtfassung; optional argv[2] = PFC-Fassung
r = lambda f: (SRC / f).read_text(encoding="utf-8")

TAB_L, TAB_M, TAB_Q = "t_logik", "t_io_modbus", "t_io_mqtt"
MB, BROKER = "c_modbus", "c_mqtt"
UI_BASE, UI_THEME = "ui_base", "ui_theme"
TAB_MOD, UI_PAGE_MOD, G_MOD = "t_module", "ui_page_mod", "ui_g_mod"

def fn(id, z, name, code, x, y, wires, outputs=1):
    return {"id": id, "type": "function", "z": z, "name": name, "func": code, "outputs": outputs,
            "timeout": 0, "noerr": 0, "initialize": "", "finalize": "", "libs": [],
            "x": x, "y": y, "wires": wires}

def inject(id, z, name, x, y, wires, repeat="", once=False, delay=0.1, topic=""):
    return {"id": id, "type": "inject", "z": z, "name": name, "props": [{"p": "topic", "vt": "str"}],
            "repeat": repeat, "crontab": "", "once": once, "onceDelay": delay, "topic": topic,
            "x": x, "y": y, "wires": wires}

def comment(id, z, name, info, x, y):
    return {"id": id, "type": "comment", "z": z, "name": name, "info": info, "x": x, "y": y, "wires": []}

nodes = [
    {"id": TAB_L, "type": "tab", "label": "PFC Zyklus", "disabled": False,
     "info": "Sammelt im Takt 100 ms die Ausgänge der Bausteine (Ausgang DO/AO), schaltet ohne gültige I/O-Daten alles ab\nund sendet an den I/O-Adapter (Lebenszeichen für den Watchdog des Gateways).\nI/O kommt über genau einen der beiden Adapter-Tabs. Diesen Tab nicht ändern."},
    {"id": TAB_M, "type": "tab", "label": "I/O-Adapter Modbus TCP", "disabled": False,
     "info": "Für einen lokalen Modbus-Server mit 750-352/-362-Zuordnung (z. B. wagoautomation/pfc-modbus-server).\nFC2 ab 0 = DI, FC4 ab 0 = AI, FC15 ab 0 = DO."},
    {"id": TAB_Q, "type": "tab", "label": "I/O-Adapter MQTT (kbus-gateway)", "disabled": True,
     "info": "Für pfcdiederick/mqtt-kbus-gateway (Topics kbus/di/<n>, kbus/ai/<n>, kbus/do/all/set).\nAktivieren und dafür den Modbus-Tab deaktivieren."},

    # ---------- Zyklus-Tab ----------
    comment("cm_l1", TAB_L, "Zentraler Zyklus: Ausgänge sammeln, sicherer Zustand, Watchdog",
            "Kanalzahlen kommen mit dem MQTT-Adapter automatisch vom Gateway. Der Node 'Hardware' gilt nur bis dahin bzw. für Modbus.", 300, 40),
    inject("in_start", TAB_L, "Start", 110, 100, [["fn_hw"]], once=True, delay=0.5, topic="startup"),
    fn("fn_hw", TAB_L, "Hardware", r("hardware.js"), 270, 100, [], outputs=0),
    inject("in_takt", TAB_L, "Takt 100 ms", 120, 180, [["fn_cycle"]], repeat="0.1", once=True, delay=1, topic="tick"),
    fn("fn_cycle", TAB_L, "Zyklus (Ausgänge)", r("cycle.js"), 320, 180, [["lo_do"]]),
    {"id": "lo_do", "type": "link out", "z": TAB_L, "name": "Ausgänge an I/O-Adapter", "mode": "link",
     "links": ["li_mb_do", "li_mq_do"], "x": 525, "y": 180, "wires": []},

    # ---------- Modbus-Adapter ----------
    inject("in_mb_takt", TAB_M, "Takt 100 ms", 120, 80, [["fn_mb_req"]], repeat="0.1", once=True, delay=1),
    fn("fn_mb_req", TAB_M, "Leseanfragen DI/AI", r("mb_request.js"), 310, 80, [["mb_get"]]),
    {"id": "mb_get", "type": "modbus-flex-getter", "z": TAB_M, "name": "lesen", "showStatusActivities": False,
     "showErrors": True, "showWarnings": True, "logIOActivities": False, "server": MB, "useIOFile": False,
     "ioFile": "", "useIOForPayload": False, "emptyMsgOnFail": False, "keepMsgProperties": True,
     "delayOnStart": False, "startDelayTime": "", "x": 500, "y": 80, "wires": [["fn_mb_store"], []]},
    fn("fn_mb_store", TAB_M, "Eingänge speichern", r("mb_store.js"), 680, 80, [], outputs=0),
    {"id": "li_mb_do", "type": "link in", "z": TAB_M, "name": "DO", "links": ["lo_do"], "x": 135, "y": 160, "wires": [["fn_mb_write"]]},
    fn("fn_mb_write", TAB_M, "Coils schreiben FC15", r("mb_write.js"), 310, 160, [["mb_write"]]),
    {"id": "mb_write", "type": "modbus-flex-write", "z": TAB_M, "name": "schreiben", "showStatusActivities": False,
     "showErrors": True, "showWarnings": True, "server": MB, "emptyMsgOnFail": False, "keepMsgProperties": False,
     "delayOnStart": False, "startDelayTime": "", "x": 510, "y": 160, "wires": [[], []]},
    {"id": "ct_mb", "type": "catch", "z": TAB_M, "name": "Modbus-Fehler", "scope": ["mb_get", "mb_write"],
     "uncaught": False, "x": 130, "y": 240, "wires": [["fn_mb_err"]]},
    fn("fn_mb_err", TAB_M, "Fehler merken", r("io_error.js"), 310, 240, [], outputs=0),

    # ---------- MQTT-Adapter (deaktiviert) ----------
    {"id": "mq_in", "type": "mqtt in", "z": TAB_Q, "name": "kbus/#", "topic": "kbus/#", "qos": "0",
     "datatype": "utf8", "broker": BROKER, "nl": False, "rap": True, "rh": 0, "inputs": 0,
     "x": 110, "y": 80, "wires": [["fn_mq_store"]]},
    fn("fn_mq_store", TAB_Q, "Eingänge + Modulliste", r("mq_store.js"), 310, 80, [], outputs=0),
    {"id": "st_mq", "type": "status", "z": TAB_Q, "name": "Broker-Status", "scope": ["mq_in"], "x": 120, "y": 140, "wires": [["fn_mq_alive"]]},
    inject("in_mq_takt", TAB_Q, "Takt 100 ms", 120, 190, [["fn_mq_alive"]], repeat="0.1", once=True, delay=1),
    fn("fn_mq_alive", TAB_Q, "Gültigkeit", r("mq_alive.js"), 320, 160, [], outputs=0),
    {"id": "li_mq_do", "type": "link in", "z": TAB_Q, "name": "DO", "links": ["lo_do"], "x": 135, "y": 260, "wires": [["fn_mq_write"]]},
    fn("fn_mq_write", TAB_Q, "kbus/do/all/set", r("mq_write.js"), 310, 260, [["mq_out"]]),
    inject("in_mq_led", TAB_Q, "Takt 0,5 s", 120, 320, [["fn_mq_led"]], repeat="0.5", once=True, delay=2),
    fn("fn_mq_led", TAB_Q, "LEDs U1–U6 senden", r("mq_led.js"), 310, 320, [["mq_out"]]),
    inject("in_mq_reg", TAB_Q, "Takt 250 ms", 120, 380, [["fn_mq_reg"]], repeat="0.25", once=True, delay=5),
    fn("fn_mq_reg", TAB_Q, "AO-Status abfragen (Register 6)", r("mq_regpoll.js"), 330, 380, [["mq_out"]]),
    {"id": "li_mq_mod", "type": "link in", "z": TAB_Q, "name": "Moduleinstellungen", "links": ["lo_mod_mq"],
     "x": 135, "y": 440, "wires": [["mq_out"]]},
    {"id": "mq_out", "type": "mqtt out", "z": TAB_Q, "name": "", "topic": "", "qos": "", "retain": "",
     "respTopic": "", "contentType": "", "userProps": "", "correl": "", "expiry": "", "broker": BROKER,
     "x": 500, "y": 260, "wires": []},

    # ---------- Modulübersicht (eigene Dashboard-Seite /dashboard/module) ----------
    {"id": TAB_MOD, "type": "tab", "label": "Modulübersicht", "disabled": False,
     "info": "Zeigt die vom kbus-gateway erkannten Module mit Live-Werten und vergleicht sie mit einer gespeicherten Referenz.\nDashboard: /dashboard/module"},
    inject("in_mod", TAB_MOD, "Takt 1 s", 110, 80, [["fn_mod"]], repeat="1", once=True, delay=3, topic="tick"),
    fn("fn_mod", TAB_MOD, "Modulübersicht + Abgleich", r("modules_page.js"), 320, 80, [["ui_modules"], ["lo_mod_mq"]], outputs=2),
    {"id": "lo_mod_mq", "type": "link out", "z": TAB_MOD, "name": "Einstellungen an kbus-gateway", "mode": "link",
     "links": ["li_mq_mod"], "x": 545, "y": 140, "wires": []},
    {"id": "ui_modules", "type": "ui-template", "z": TAB_MOD, "group": G_MOD, "page": "", "ui": "",
     "name": "Module", "order": 1, "width": "0", "height": "0", "head": "", "format": r("modules.vue"),
     "storeOutMessages": True, "passthru": False, "resendOnRefresh": True, "templateScope": "local",
     "className": "", "x": 540, "y": 80, "wires": [["fn_mod"]]},

    # ---------- Konfigurationsknoten ----------
    {"id": MB, "type": "modbus-client", "name": "PFC lokal 127.0.0.1:502", "clienttype": "tcp",
     "bufferCommands": True, "stateLogEnabled": False, "queueLogEnabled": False, "failureLogEnabled": True,
     "tcpHost": "127.0.0.1", "tcpPort": "502", "tcpType": "DEFAULT", "serialPort": "/dev/ttyUSB",
     "serialType": "RTU-BUFFERD", "serialBaudrate": "9600", "serialDatabits": "8", "serialStopbits": "1",
     "serialParity": "none", "serialConnectionDelay": "100", "serialAsciiResponseStartDelimiter": "0x3A",
     "unit_id": "1", "commandDelay": "1", "clientTimeout": "1000", "reconnectOnTimeout": True,
     "reconnectTimeout": "2000", "parallelUnitIdsAllowed": True, "showErrors": False, "showWarnings": True,
     "showLogs": False},
    {"id": BROKER, "type": "mqtt-broker", "name": "PFC lokal 127.0.0.1:1883", "broker": "127.0.0.1",
     "port": "1883", "clientid": "", "autoConnect": True, "usetls": False, "protocolVersion": "4",
     "keepalive": "15", "cleansession": True, "autoUnsubscribe": True, "birthTopic": "", "birthQos": "0",
     "birthPayload": "", "birthMsg": {}, "closeTopic": "", "closeQos": "0", "closePayload": "",
     "closeMsg": {}, "willTopic": "", "willQos": "0", "willPayload": "", "willMsg": {}, "userProps": "",
     "sessionExpiry": ""},
    {"id": UI_BASE, "type": "ui-base", "name": "PFC300", "path": "/dashboard", "appIcon": "",
     "includeClientData": True, "acceptsClientConfig": ["ui-notification", "ui-control"],
     "showPathInSidebar": False, "headerContent": "page", "navigationStyle": "default", "titleBarStyle": "default"},
    {"id": UI_THEME, "type": "ui-theme", "name": "Standard",
     "colors": {"surface": "#ffffff", "primary": "#0094ce", "bgPage": "#eeeeee", "groupBg": "#ffffff", "groupOutline": "#cccccc"},
     "sizes": {"density": "default", "pagePadding": "12px", "groupGap": "12px", "groupBorderRadius": "4px", "widgetGap": "12px"}},
    {"id": UI_PAGE_MOD, "type": "ui-page", "name": "Module", "ui": UI_BASE, "path": "/module", "icon": "view-list",
     "layout": "grid", "theme": UI_THEME, "breakpoints": [{"name": "Default", "px": "0", "cols": "3"},
     {"name": "Tablet", "px": "576", "cols": "6"}, {"name": "Desktop", "px": "1024", "cols": "12"}],
     "order": 1, "className": "", "visible": "true", "disabled": "false"},
    {"id": G_MOD, "type": "ui-group", "name": "Erkannte Module (KBUS)", "page": UI_PAGE_MOD, "width": "12", "height": "1",
     "order": 1, "showTitle": True, "className": "", "visible": "true", "disabled": "false", "groupType": "default"},
]

# ---------- Beispiel-Tab: grafische Logik mit den Bausteinen aus node-red-pfc-logik ----------
TAB_G = "t_logik_grafisch"
def blk(id, typ, x, y, wires, **kw):
    n = {"id": id, "type": typ, "z": TAB_G, "name": kw.pop("name", ""), "x": x, "y": y, "wires": wires}
    n.update(kw)
    return n
example = [
    {"id": TAB_G, "type": "tab", "label": "Logik grafisch (Beispiel)", "disabled": True,   # bewusst aktivieren: schaltet echte Ausgänge
     "info": "BEISPIEL, ab Werk deaktiviert. Aktivieren: Doppelklick auf den Tab-Reiter → Aktiviert, dann Deploy.\n"
             "Achtung: schaltet dann echte Ausgänge (DO 1, DO 4) abhängig von DI 3 und DI 4.\n"
             "Logik aus Bausteinen der Palette 'PFC300' (Paket node-red-pfc-logik).\n"
             "Mehrere Bausteine auf demselben DO werden ODER-verknüpft."},
    comment("cm_g1", TAB_G, "Beispiel: Bausteine aus den Paletten PFC300 und Logik ziehen und verdrahten, dann Deploy",
            "Eingänge (grün) → Funktionsbausteine (blau/grau) → Ausgänge (orange).\n"
            "Gatter (UND/ODER) unterscheiden ihre Eingänge über msg.topic = Name des Bausteins.", 330, 40),
    blk("g_di3", "pfc-di", 120, 120, [["g_tog", "g_and"]], ch=3, name="Taster 3"),
    blk("g_di4", "pfc-di", 120, 200, [["g_and"]], ch=4, name="Taster 4"),
    blk("g_tog", "pfc-toggle", 320, 120, [["g_do4", "g_led1"]], name="Stromstoß 1"),
    blk("g_led1", "pfc-led", 530, 60, [], led=1, onColor="gruen", onBlink=False, offColor="aus", offBlink=False, ms=500, name="Anzeige Licht 4"),
    blk("g_do4", "pfc-do", 530, 120, [], ch=4, name="Licht 4"),
    blk("g_and", "pfc-and", 320, 200, [["g_del"]], inputs=2, name="Beide Taster"),
    blk("g_del", "pfc-delay", 520, 200, [["g_do1"]], mode="off", time=5, name="Nachlauf"),
    blk("g_do1", "pfc-do", 720, 200, [], ch=1, name="Lüfter"),
]

def write(path, data):
    ids = [n["id"] for n in data]
    assert len(ids) == len(set(ids)), "doppelte IDs"
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("geschrieben:", path, len(data), "Nodes")

# Beispiel-Tab nicht mehr im Flow, sondern zum Import in examples/ (nicht zwingend benötigt)
write(pathlib.Path(__file__).resolve().parent.parent / "examples" / "logik-beispiel.json", example)

# 1) Gesamtfassung: beide Adapter (Modbus aktiv, MQTT deaktiviert)
write(OUT, nodes)

# 2) PFC-Fassung: nur MQTT-Adapter. Kanalzahlen hier nur Startwerte bis zur ersten
#    Modulliste des Gateways (kbus/modules), danach übernimmt der Flow die erkannten Werte.
if len(sys.argv) > 2:
    hw = {"DI": 4, "DO": 4, "AI": 0}
    pfc = []
    for n in nodes:
        if n.get("z") == TAB_M or n["id"] in (TAB_M, MB):
            continue
        n = dict(n)
        if n["id"] == TAB_Q: n["disabled"] = False
        if n["id"] == "lo_do": n["links"] = ["li_mq_do"]
        if n["id"] == "fn_hw":
            s = n["func"]
            s = s.replace("DI: 16,", "DI: %d, " % hw["DI"]).replace("DO: 16,", "DO: %d, " % hw["DO"]).replace("AI: 4,", "AI: %d," % hw["AI"])
            assert "DI: %d," % hw["DI"] in s
            n["func"] = s
        pfc.append(n)
    write(pathlib.Path(sys.argv[2]), pfc)
