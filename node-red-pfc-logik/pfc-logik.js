// Logikbausteine für den WAGO PFC300 (Node-RED ohne CODESYS).
//
// Zusammenspiel mit dem Flow "PFC Logik + Konfiguration":
//   - Eingänge lesen das globale Eingangsabbild  global.io = {di:[], ai:[], diTs, aiTs}
//     (geschrieben vom Tab "I/O-Adapter MQTT"). Daten älter als STALE_MS gelten als ungültig.
//   - Ausgänge melden ihren Sollwert in global.doReq = { <node-id>: {ch, v} }.
//     Der Node "Zyklus (Logik)" verknüpft das per ODER mit den Dashboard-Plätzen, schaltet bei
//     ungültigen Eingangsdaten alles ab und schreibt an das Gateway (Watchdog, sicherer Zustand).
//   - Bausteine senden nur bei Änderung. msg.topic = Name des Bausteins (für UND/ODER).
//   - msg.init = true kennzeichnet den ERSTEN Wert eines Eingangs nach dem Start (Startwert).
//     Stromstoß/Treppenlicht werten ihn nicht als Flanke (Schutz vor Umschalten beim Einschalten);
//     Verknüpfungen reichen die Kennung weiter. Nachrichten ohne init (inject, ui-button …)
//     lösen sofort aus.
module.exports = function (RED) {
    'use strict';
    const STALE_MS = 500;
    const POLL_MS = 50;

    const withInit = (msg, m) => { if (msg && msg.init === true) m.init = true; return m; };
    const asBool = (p) => p === true || p === 1 || p === 'true' || p === '1' || p === 'on';
    const topicOf = (node, cfg, fallback) => (cfg.name && cfg.name.trim()) || fallback || node.id;
    const showBool = (node, v, extra) =>
        node.status({ fill: v ? 'green' : 'grey', shape: v ? 'dot' : 'ring', text: (v ? 'EIN' : 'AUS') + (extra ? ' · ' + extra : '') });

    // ---------------------------------------------------------------- Digitaleingang
    function PfcDi(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const ch = parseInt(cfg.ch, 10);
        const topic = topicOf(node, cfg, 'DI' + ch);
        let last;               // undefined bis zum ersten gültigen Wert
        let valid = null;
        const timer = setInterval(() => {
            const io = node.context().global.get('io') || {};
            const ok = Array.isArray(io.di) && io.diTs > 0 && Date.now() - io.diTs < STALE_MS;
            if (!ok) {
                if (valid !== false) node.status({ fill: 'red', shape: 'ring', text: 'keine I/O-Daten' });
                valid = false;
                return;                                  // nichts senden: Zyklus schaltet Ausgänge ab
            }
            const hw = node.context().global.get('hw') || {};
            if (!(ch >= 1 && ch <= (hw.DI || io.di.length))) {
                if (valid !== 'range') node.status({ fill: 'red', shape: 'dot', text: 'DI ' + cfg.ch + ' existiert nicht' });
                valid = 'range';
                return;
            }
            const v = !!io.di[ch - 1];
            if (v !== last || valid !== true) {
                if (v !== last) node.send(last === undefined ? { topic, payload: v, init: true } : { topic, payload: v });
                last = v;
                valid = true;
                showBool(node, v, 'DI ' + ch);
            }
        }, POLL_MS);
        node.on('close', () => clearInterval(timer));
    }
    RED.nodes.registerType('pfc-di', PfcDi);

    // ---------------------------------------------------------------- Signalarten (Skalierung)
    // Rohwert (INT16 aus dem Prozessabbild) <-> technischer Wert. r0/v0 und r1/v1 = zwei Punkte der Geraden.
    // Standardformat der WAGO-Analogmodule: Messbereichsendwert = 32767 (0x7FFF).
    const SIG = {
        temp:   { r0: 0, v0: 0,  r1: 10,    v1: 1,   unit: '°C', dec: 1, fault: true },   // 750-450/451/498 u. a.: 0,1 °C/Digit
        u010:   { r0: 0, v0: 0,  r1: 32767, v1: 10,  unit: 'V',  dec: 2, min: 0, max: 32767 },
        u1010:  { r0: 0, v0: 0,  r1: 32767, v1: 10,  unit: 'V',  dec: 2, min: -32768, max: 32767 },
        i020:   { r0: 0, v0: 0,  r1: 32767, v1: 20,  unit: 'mA', dec: 2, min: 0, max: 32767 },
        i420:   { r0: 0, v0: 4,  r1: 32767, v1: 20,  unit: 'mA', dec: 2, min: 0, max: 32767 },
        u030:   { r0: 0, v0: 0,  r1: 32767, v1: 30,  unit: 'V',  dec: 2, min: 0, max: 32767 },
        raw:    { r0: 0, v0: 0,  r1: 1,     v1: 1,   unit: '',   dec: 0, min: -32768, max: 32767 },
        rawu:   { r0: 0, v0: 0,  r1: 1,     v1: 1,   unit: '',   dec: 0, min: 0, max: 65535, unsigned: true },
        // Widerstand aus einem Widerstandsfühler-Modul in der Werkseinstellung Pt100 (750-450, -451 …): das Modul misst
        // den Widerstand und liefert ihn als Pt100-Temperatur (0,1 °C/Digit); hier über die Pt100-Kennlinie
        // (IEC 60751) zurückgerechnet. Bereich −200 … 850 °C = 18,52 … 390,48 Ω.
        ohm:    { unit: 'Ω', dec: 2, fault: true, conv: (raw) => pt100Ohm(raw / 10) }
    };
    // Pt100 nach IEC 60751 (Callendar-Van Dusen): Widerstand in Ω zu einer Temperatur in °C
    function pt100Ohm(t) {
        const A = 3.9083e-3, B = -5.775e-7, C = -4.183e-12;
        return 100 * (1 + A * t + B * t * t + (t < 0 ? C * (t - 100) * t * t * t : 0));
    }
    function sigOf(cfg) {
        if (cfg.signal === 'custom') {
            const n = (x, d) => (isFinite(Number(x)) ? Number(x) : d);
            return { r0: n(cfg.r0, 0), v0: n(cfg.v0, 0), r1: n(cfg.r1, 32767), v1: n(cfg.v1, 100),
                     unit: cfg.unit || '', dec: 2, min: -32768, max: 32767 };
        }
        return SIG[cfg.signal] || SIG.temp;
    }
    // Widerstandsfühler-Module (Pt/Ni): offener Eingang / Drahtbruch = Bereichsende 850,0 °C (Rohwert 8500).
    // Thermoelement-Module (750-469/-498) messen auch darüber und melden Fehler selbst mit 32767.
    const RTD_TYPES = [450, 451, 461, 464];
    const RTD_OPEN = 8500;
    function isRtdChannel(global, ch) {
        const mods = global.get('modules');                       // nur mit MQTT-Adapter (kbus-gateway)
        if (!Array.isArray(mods)) return false;
        const m = mods.find(x => x && x.channels && Array.isArray(x.channels.ai) && x.channels.ai.includes(ch));
        return !!m && RTD_TYPES.includes(m.typeCode);
    }
    const toValue = (s, raw) => s.conv ? s.conv(raw) : s.v0 + (raw - s.r0) * (s.v1 - s.v0) / (s.r1 - s.r0);
    const toRaw = (s, v) => Math.round(s.r0 + (v - s.v0) * (s.r1 - s.r0) / (s.v1 - s.v0));
    const fmt = (s, v) => v.toFixed(s.dec) + (s.unit ? ' ' + s.unit : '');

    // ---------------------------------------------------------------- Analogeingang
    function PfcAi(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const ch = parseInt(cfg.ch, 10);
        const topic = topicOf(node, cfg, 'AI' + ch);
        const s = sigOf(cfg);
        const dec = cfg.decimals === '' || cfg.decimals === undefined ? s.dec : Math.max(0, parseInt(cfg.decimals, 10) || 0);
        const band = Math.max(0, Number(cfg.deadband) || 0);
        let last;               // zuletzt gesendeter Wert (Zahl oder null)
        let sentAi = false;
        const timer = setInterval(() => {
            const io = node.context().global.get('io') || {};
            const hw = node.context().global.get('hw') || {};
            let v = null, why = 'keine I/O-Daten';
            const ok = Array.isArray(io.ai) && io.aiTs > 0 && Date.now() - io.aiTs < STALE_MS;
            if (ok) {
                if (!(ch >= 1 && ch <= (hw.AI || io.ai.length)) || typeof io.ai[ch - 1] !== 'number') {
                    why = 'AI ' + cfg.ch + ' existiert nicht';
                } else {
                    let raw = io.ai[ch - 1];                              // INT16
                    if (s.fault && (raw === 32767 || raw === -32768)) { why = 'Fühlerfehler'; raw = null; }
                    else if (s.fault && raw >= RTD_OPEN && isRtdChannel(node.context().global, ch)) { why = 'Fühler fehlt / Drahtbruch'; raw = null; }
                    if (raw !== null) {
                        if (s.unsigned && raw < 0) raw += 65536;
                        v = Number(toValue(s, raw).toFixed(dec));
                    }
                }
            }
            let changed;
            if (v === null || last === undefined || last === null) changed = v !== last;
            else changed = band > 0 ? Math.abs(v - last) >= band : v !== last;
            if (changed) {
                const first = !sentAi; sentAi = true;
                last = v;
                node.send(first ? { topic, payload: v, unit: s.unit, channel: ch, init: true } : { topic, payload: v, unit: s.unit, channel: ch });
                node.status(v === null ? { fill: 'red', shape: 'ring', text: why }
                                       : { fill: 'blue', shape: 'dot', text: v.toFixed(dec) + (s.unit ? ' ' + s.unit : '') + ' (AI ' + ch + ')' });
            }
        }, POLL_MS * 4);
        node.on('close', () => clearInterval(timer));
    }
    RED.nodes.registerType('pfc-ai', PfcAi);

    // ---------------------------------------------------------------- Analogausgang
    function PfcAo(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const ch = parseInt(cfg.ch, 10);
        const s = sigOf(cfg.signal === 'temp' ? { signal: 'u010' } : cfg);
        const g = node.context().global;
        node.status({ fill: 'grey', shape: 'ring', text: 'noch kein Wert (0)' });
        node.on('input', (msg, send, done) => {
            const v = Number(msg.payload);
            if (msg.payload === null || msg.payload === '' || !isFinite(v)) {
                node.status({ fill: 'yellow', shape: 'ring', text: 'kein Zahlenwert: ' + String(msg.payload).slice(0, 20) });
                return done();
            }
            let raw = Math.min(s.max, Math.max(s.min, toRaw(s, v)));
            const word = raw < 0 ? raw + 65536 : raw;                    // Gateway erwartet 0..65535
            const req = g.get('aoReq') || {};
            req[node.id] = { ch, v: word };
            g.set('aoReq', req);
            const hw = g.get('hw') || {};
            if (hw.AO !== undefined && !(ch >= 1 && ch <= hw.AO)) node.status({ fill: 'red', shape: 'dot', text: 'AO ' + cfg.ch + ' existiert nicht' });
            else node.status({ fill: 'blue', shape: 'dot', text: fmt(s, toValue(s, raw)) + ' (AO ' + ch + ', roh ' + raw + ')' });
            done();
        });
        node.on('close', (removed, done) => {
            const req = g.get('aoReq') || {};
            delete req[node.id];
            g.set('aoReq', req);
            done();
        });
    }
    RED.nodes.registerType('pfc-ao', PfcAo);

    // ---------------------------------------------------------------- Anwender-LED U1..U6
    // Meldet den Befehl in global.ledReq = { u1: 'gruen:blink:500', ... }. Der Node "LEDs senden"
    // im MQTT-Adapter schickt ihn an den LED-Dienst (pfc/led/u<n>/set), bei Änderung und alle 5 s.
    const LED_COLORS = ['aus', 'gruen', 'rot', 'gelb'];
    const ledCmd = (color, blink, ms) => (color === 'aus' || !blink) ? color : color + ':blink:' + ms;
    function PfcLed(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const u = 'u' + Math.min(6, Math.max(1, parseInt(cfg.led, 10) || 1));
        const ms = Math.max(50, parseInt(cfg.ms, 10) || 500);
        const onCmd = ledCmd(LED_COLORS.includes(cfg.onColor) ? cfg.onColor : 'gruen', !!cfg.onBlink, ms);
        const offCmd = ledCmd(LED_COLORS.includes(cfg.offColor) ? cfg.offColor : 'aus', !!cfg.offBlink, ms);
        const g = node.context().global;
        const fill = { aus: 'grey', gruen: 'green', rot: 'red', gelb: 'yellow' };
        const set = (cmd) => {
            const req = g.get('ledReq') || {};
            req[u] = cmd;
            g.set('ledReq', req);
            const c = cmd.split(':')[0];
            node.status({ fill: fill[c] || 'grey', shape: cmd.includes('blink') ? 'ring' : 'dot', text: u.toUpperCase() + ' ' + cmd.replace(':blink:', ' blinkt ') + (cmd.includes('blink') ? ' ms' : '') });
        };
        set(offCmd);
        node.on('input', (msg, send, done) => {
            const p = msg.payload;
            if (typeof p === 'string' && /^(aus|gruen|rot|gelb)(:blink(:\d+)?)?$/.test(p)) set(p);   // direkter Befehl
            else set(asBool(p) ? onCmd : offCmd);
            done();
        });
        node.on('close', (removed, done) => { set('aus'); done(); });
    }
    RED.nodes.registerType('pfc-led', PfcLed);

    // ---------------------------------------------------------------- Grenzwertschalter
    function PfcLimit(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const topic = topicOf(node, cfg);
        const limit = Number(cfg.limit) || 0;
        const hyst = Math.max(0, Number(cfg.hyst) || 0);
        const above = cfg.op !== 'below';
        let on = false, sent;
        node.on('input', (msg, send, done) => {
            const v = msg.payload;
            if (typeof v !== 'number' || !isFinite(v)) {
                on = false;
                node.status({ fill: 'red', shape: 'ring', text: 'kein Messwert → AUS' });
            } else {
                if (above) { if (v > limit) on = true; else if (v <= limit - hyst) on = false; }
                else       { if (v < limit) on = true; else if (v >= limit + hyst) on = false; }
                node.status({ fill: on ? 'green' : 'grey', shape: on ? 'dot' : 'ring', text: v + ' → ' + (on ? 'EIN' : 'AUS') });
            }
            if (on !== sent) { sent = on; send(withInit(msg, { topic, payload: on })); }
            done();
        });
    }
    RED.nodes.registerType('pfc-limit', PfcLimit);

    // ---------------------------------------------------------------- Digitalausgang
    function PfcDo(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const ch = parseInt(cfg.ch, 10);
        const g = node.context().global;
        const write = (v) => {
            const req = g.get('doReq') || {};
            req[node.id] = { ch, v };
            g.set('doReq', req);
            const hw = g.get('hw') || {};
            if (hw.DO && !(ch >= 1 && ch <= hw.DO)) node.status({ fill: 'red', shape: 'dot', text: 'DO ' + cfg.ch + ' existiert nicht' });
            else showBool(node, v, 'DO ' + ch);
        };
        write(false);
        node.on('input', (msg, send, done) => { write(asBool(msg.payload)); done(); });
        node.on('close', (removed, done) => {
            const req = g.get('doReq') || {};
            delete req[node.id];
            g.set('doReq', req);
            done();
        });
    }
    RED.nodes.registerType('pfc-do', PfcDo);

    // ---------------------------------------------------------------- Stromstoß (Toggle)
    function PfcToggle(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const topic = topicOf(node, cfg);
        const ctx = node.context();
        let state = false;
        try { state = !!ctx.get('state', 'persist'); } catch (e) { state = !!ctx.get('state'); }
        const save = () => { try { ctx.set('state', state, 'persist'); } catch (e) { ctx.set('state', state); } };
        let prev;                // undefined: noch kein Wert
        showBool(node, state);
        const t = setTimeout(() => node.send({ topic, payload: state, init: true }), 500);  // Zustand nach Start melden (Startwert)
        node.on('input', (msg, send, done) => {
            if (msg.topic === 'reset') { state = false; save(); send({ topic, payload: state }); showBool(node, state); return done(); }
            const v = asBool(msg.payload);
            if (prev === undefined && !msg.init) prev = false;   // manuelle Quelle: erste Flanke zählt
            if (prev === false && v) {
                state = !state; save();
                send({ topic, payload: state });
                showBool(node, state);
            }
            prev = v;
            done();
        });
        node.on('close', () => clearTimeout(t));
    }
    RED.nodes.registerType('pfc-toggle', PfcToggle);

    // ---------------------------------------------------------------- Treppenlicht
    function PfcStaircase(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const topic = topicOf(node, cfg);
        const ms = Math.max(1, Number(cfg.time) || 0) * 1000;
        let prev, timer = null, on = false;
        const set = (v) => {
            if (v !== on) { on = v; node.send({ topic, payload: on }); }
            showBool(node, on, on ? 'läuft' : '');
        };
        showBool(node, false);
        node.on('input', (msg, send, done) => {
            const v = asBool(msg.payload);
            if (prev === undefined && !msg.init) prev = false;   // manuelle Quelle: erste Flanke zählt
            if (prev === false && v) {                       // nachtriggerbar
                clearTimeout(timer);
                set(true);
                timer = setTimeout(() => { timer = null; set(false); }, ms);
            }
            prev = v;
            done();
        });
        node.on('close', () => clearTimeout(timer));
    }
    RED.nodes.registerType('pfc-staircase', PfcStaircase);

    // ---------------------------------------------------------------- Thermostat
    function PfcThermostat(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const topic = topicOf(node, cfg);
        const soll = Number(cfg.setpoint);                         // °C (Eingang AI mit Signalart Temperatur)
        const hyst = Math.max(0.1, Number(cfg.hyst) || 0);
        const cool = cfg.mode === 'cool';
        let on = false, sent;
        let curInit = false;
        const out = (v) => { if (v !== sent) { sent = v; node.send(curInit ? { topic, payload: v, init: true } : { topic, payload: v }); } };
        node.on('input', (msg, send, done) => {
            const t = msg.payload;
            curInit = msg.init === true;
            if (typeof t !== 'number' || !isFinite(t)) {
                on = false;                                         // Fühler-/I/O-Fehler → aus
                node.status({ fill: 'red', shape: 'ring', text: 'kein Messwert → AUS' });
            } else {
                if (!cool) { if (t < soll - hyst) on = true; else if (t >= soll) on = false; }
                else       { if (t > soll + hyst) on = true; else if (t <= soll) on = false; }
                node.status({ fill: on ? 'green' : 'grey', shape: on ? 'dot' : 'ring',
                              text: t.toFixed(1) + ' °C → ' + (on ? 'EIN' : 'AUS') });
            }
            out(on);
            done();
        });
    }
    RED.nodes.registerType('pfc-thermostat', PfcThermostat);

    // ---------------------------------------------------------------- UND / ODER
    function makeGate(type, fn) {
        function Gate(cfg) {
            RED.nodes.createNode(this, cfg);
            const node = this;
            const topic = topicOf(node, cfg);
            const n = Math.max(2, parseInt(cfg.inputs, 10) || 2);
            const vals = {};
            let sent;
            node.on('input', (msg, send, done) => {
                const key = String(msg.topic === undefined ? '' : msg.topic);
                vals[key] = asBool(msg.payload);
                const keys = Object.keys(vals);
                const list = keys.map(k => vals[k]);
                while (list.length < n) list.push(false);          // noch nicht gemeldete Eingänge = AUS
                const r = fn(list);
                if (keys.length > n) node.status({ fill: 'yellow', shape: 'ring', text: keys.length + ' Eingänge, eingestellt ' + n });
                else showBool(node, r, keys.length + '/' + n);
                if (r !== sent) { sent = r; send(withInit(msg, { topic, payload: r })); }
                done();
            });
        }
        RED.nodes.registerType(type, Gate);
    }
    makeGate('pfc-and', l => l.every(Boolean));
    makeGate('pfc-or', l => l.some(Boolean));

    // ---------------------------------------------------------------- NICHT
    function PfcNot(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const topic = topicOf(node, cfg);
        let sent;
        node.on('input', (msg, send, done) => {
            const r = !asBool(msg.payload);
            showBool(node, r);
            if (r !== sent) { sent = r; send(withInit(msg, { topic, payload: r })); }
            done();
        });
    }
    RED.nodes.registerType('pfc-not', PfcNot);

    // ---------------------------------------------------------------- Verzögerung (TON / TOF)
    function PfcDelay(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const topic = topicOf(node, cfg);
        const ms = Math.max(0, Number(cfg.time) || 0) * 1000;
        const offDelay = cfg.mode === 'off';
        let timer = null, out = false, sentOnce = false, curInit = false;
        const set = (v, init) => {
            if (v !== out || !sentOnce) { out = v; sentOnce = true; node.send(init ? { topic, payload: v, init: true } : { topic, payload: v }); }
            showBool(node, out);
        };
        showBool(node, false);
        node.on('input', (msg, send, done) => {
            const v = asBool(msg.payload);
            curInit = msg.init === true;
            clearTimeout(timer); timer = null;
            if (!offDelay) {                                         // Einschaltverzögerung
                if (v) { if (!out) { node.status({ fill: 'yellow', shape: 'dot', text: 'wartet' }); timer = setTimeout(() => set(true), ms); } }
                else set(false, curInit);
            } else {                                                 // Ausschaltverzögerung
                if (v) set(true, curInit);
                else if (out) { node.status({ fill: 'yellow', shape: 'dot', text: 'läuft nach' }); timer = setTimeout(() => set(false), ms); }
                else set(false, curInit);
            }
            done();
        });
        node.on('close', () => clearTimeout(timer));
    }
    RED.nodes.registerType('pfc-delay', PfcDelay);
};
