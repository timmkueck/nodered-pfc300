// ===== Modulübersicht: erkannte KBUS-Module, Live-Werte, Abgleich mit gespeicherter Referenz =====
// Eingänge: topic 'tick' (jede Sekunde) | vom Dashboard: 'setRef', 'clearRef', 'note' {position, text}
// Speicher (Datei, 'persist'): modRef = Referenz-Modulliste, modNotes = Notizen/Bestellnummern je Position
// Ergebnis des Abgleichs zusätzlich in global.hwCheck (Hinweis auf der Hauptseite)
const TEMP_TYPES = [450, 451, 461, 464, 469, 498];     // Analogmodule mit 0,1 °C/Digit im Standardformat
const RTD_TYPES = [450, 451, 461, 464];                // Widerstandsfühler (Pt/Ni): offener Eingang = Bereichsende 850,0 °C
const RTD_OPEN = 8500;                                 // Rohwert ab dem „Fühler fehlt / Drahtbruch“ angezeigt wird
// Pt100 (Werkseinstellung 750-450/-451): Temperatur -> Widerstand nach IEC 60751, zusätzlich angezeigt
const pt100Ohm = (t) => 100 * (1 + 3.9083e-3 * t - 5.775e-7 * t * t + (t < 0 ? -4.183e-12 * (t - 100) * t * t * t : 0));
// Diagnose der Analogmodule aus Statusregister 6 je Kanal (Statusbyte laut WAGO-Handbuch; Bit 7 = RegCom, kein Fehler;
// höhere Bits sind nicht dokumentiert und werden nur im Rohwert gezeigt):
//  - Ausgänge (AO): vom Node "AO-Status abfragen" (Tab MQTT-Adapter) reihum gelesen -> global.aoStatus[pos][kanal-1] = {v, ts}
//  - Eingänge (AI): vom Gateway selbst als kbus/ai/<n>/status veröffentlicht (retained, bei Änderung) -> global.aiStatus[n-1]
const AI_BITS = { 0: 'Messbereich unterschritten', 1: 'Messbereich überschritten', 2: 'Anwendergrenze unterschritten',
                  3: 'Anwendergrenze überschritten', 5: 'Drahtbruch / Fühler fehlt', 6: 'Sammelfehler' };   // 750-458/-498, -451, -486
const STATUS_BITS = {
    597: { 5: 'Feldversorgung 24 V fehlt / zu niedrig', 6: 'Sammelfehler' },
    // 750-471 (4AI U/I, Handbuch Tab. 18/21/37): je Kanal nur EIN Fehler, Priorität Drahtbruch/Überlast > Bereich > Anwendergrenze
    471: { 0: 'Messbereich unterschritten (4–20 mA: < 3 mA)', 1: 'Messbereich überschritten (> 21 mA bzw. > 10,4 V)',
           2: 'Anwendergrenze unterschritten', 3: 'Anwendergrenze überschritten',
           4: 'Überlast (> 22 mA bzw. < −14 mA)',
           5: 'Drahtbruch: Strom < 1 mA (nur Bereich 4–20 mA / 3,6–21 mA, Kanal unbelegt?)', 6: 'Sammelfehler' },
    564: { 1:'Verdrahtungsfehler (Fremdspannung/Kurzschluss AO bzw. Sense)', 2: 'Verdrahtungsfehler AO− (Kurzschluss gegen 24 V)',
           3: 'Kurzschluss', 4: 'Drahtbruch / Ausgang offen', 5: 'Feldversorgung fehlt / zu niedrig', 6: 'Sammelfehler' }
};
const MODULE_WIDE = [597];                            // meldet Feldversorgung nur im Status von Kanal 1, gilt für das ganze Modul
const AO_STALE = 15000;                                // ms: ältere AO-Statuswerte gelten als unbekannt
const aoStatus = global.get('aoStatus') || {};
const aiStatus = global.get('aiStatus') || [];
const hex = (v) => '0x' + v.toString(16).toUpperCase().padStart(2, '0');
function decode(m, kind, raw) {
    const v = raw & 0x7f;
    if (!v) return { state: 'ok', txt: 'Status OK' };
    const bits = STATUS_BITS[m.typeCode] || (kind === 'ai' ? AI_BITS : null);
    let parts = [];
    if (bits) {
        for (let b = 6; b >= 0; b--) if (v & (1 << b)) parts.push(bits[b] || 'Bit ' + b);
        if (parts.length > 1) parts = parts.filter(x => x !== 'Sammelfehler');   // Sammelfehler nur allein nennen
    } else parts.push('siehe Handbuch des Moduls');
    return { state: 'bad', txt: parts.join(', ') + ' (' + hex(v) + ')' };   // Rohwert ohne Bit 7 und undokumentierte höhere Bits
}
function modDiag(m, online) {
    const c = m.channels || {};
    const kind = (c.ao || []).length ? 'ao' : (c.ai || []).length ? 'ai' : null;
    if (!kind) return null;
    const list = c[kind];
    const st = aoStatus[m.position] || {};
    const now = Date.now();
    const ch = list.map((n, t) => {
        let raw;
        if (kind === 'ao') {
            const s = st[t];
            if (!s || now - s.ts > AO_STALE) return { n, state: 'unknown' };
            if (s.err) return { n, state: 'unknown', txt: 'Status nicht lesbar: ' + s.err };
            raw = s.v;
        } else {
            raw = aiStatus[n - 1];
            if (!online || typeof raw !== 'number' || isNaN(raw)) return { n, state: 'unknown' };
        }
        return Object.assign({ n }, decode(m, kind, raw));
    });
    const bad = ch.filter(x => x.state === 'bad');
    const known = ch.some(x => x.state !== 'unknown');
    const K = kind.toUpperCase();
    // gleiche Meldung auf mehreren Kanälen zusammenfassen
    const uniq = [...new Set(bad.map(x => x.txt))];
    let text = !known ? (kind === 'ao' ? 'Status wird gelesen …' : 'kein Status vom Gateway') : !bad.length ? 'Status OK' : '';
    if (bad.length) text = uniq.map(u => {
        const ns = bad.filter(x => x.txt === u).map(x => x.n);
        const who = ns.length === list.length && list.length > 1 ? 'alle ' + K
            : MODULE_WIDE.includes(m.typeCode) && ns.length === 1 && ns[0] === list[0] ? 'Modul'
            : K + ' ' + ns.join(', ');
        return who + ': ' + u;
    }).join(' · ');
    return { level: bad.length ? 'bad' : known ? 'ok' : 'grey', text, ch };
}

// ---- Einstellungen der Module (Ausgang 2 -> MQTT, über das gepatchte kbus-gateway 3.5.1-reg1)
// Zurzeit nur die Signalart des 750-471: Register 32, Bits 0..3 je Kanal (Handbuch Tabelle 19).
// Lesen: kbus/module/<pos>/reg/get (id 'cfg') alle CFG_READ_S und auf Anforderung; Schreiben:
// kbus/module/<pos>/reg/set mit Codewort (id 'cfgw'), nur wenn das Gateway mit REG_WRITE=1 läuft.
// Die Antworten speichert "Eingänge + Modulliste" in global.modCfg / global.modCfgRes.
const CFG_TYPES = {
    471: { reg: 32, mask: 0x0F, values: { 0: 'Kanal aus', 1: '0–10 V', 2: '±10 V', 3: '0–20 mA', 4: '4–20 mA',
                                          5: '3,6–21 mA (NE43)', 6: '±20 mA', 7: '±200 mV' } }
};
const CFG_READ_S = 15;                                 // Register 32 alle 15 s neu lesen
const CFG_TIMEOUT = 6000;                              // ms ohne Antwort auf reg/set -> Hinweis
const CFG_MSG_KEEP = 60000;                            // Ergebnis so lange anzeigen
const modCfg = global.get('modCfg') || {};
const cfgRes = global.get('modCfgRes') || {};
const cfgPend = flow.get('modCfgPending') || {};       // 'pos/table' -> {value, ts}
const cfgMsg = flow.get('modCfgMsg') || {};           // 'pos/table' -> {txt, level, ts}
const mq = [];
// 750-471: Rohwert -> Messwert (Handbuch Tab. 21/22: Endwert 0x7FF8 = 32760; 4–20 mA und NE43: 0 = 4 mA)
function conv471(type, raw) {
    const f = raw / 32760;
    switch (type) {
        case 1: case 2: return (f * 10).toFixed(3) + ' V';
        case 3: case 6: return (f * 20).toFixed(3) + ' mA';
        case 4: case 5: return (4 + f * 16).toFixed(3) + ' mA';
        case 7: return (f * 200).toFixed(1) + ' mV';
        default: return null;
    }
}

const mods = global.get('modules') || [];
const gw = global.get('gw') || {};
const cfgMods = mods.filter(m => CFG_TYPES[m.typeCode] && ((m.channels || {}).ai || []).length);
const readCfg = () => {
    for (const m of cfgMods) for (let t = 0; t < m.channels.ai.length; t++)
        mq.push({ topic: 'kbus/module/' + m.position + '/reg/get',
                  payload: JSON.stringify({ table: t, register: CFG_TYPES[m.typeCode].reg, id: 'cfg' }) });
};
if (gw.status === 'online') {
    if (msg.topic === 'tick') {
        const k = context.get('cfgTick') || 0;
        context.set('cfgTick', k + 1);
        if (k % CFG_READ_S === 0) readCfg();
    } else if (msg.topic === 'cfgRead') readCfg();
}
if (msg.topic === 'cfgSet' && msg.payload) {
    const pos = Number(msg.payload.position), table = Number(msg.payload.table), value = Number(msg.payload.value);
    const m = mods.find(x => x.position === pos);
    const ct = m && CFG_TYPES[m.typeCode];
    const key = pos + '/' + table;
    if (!ct || !(table >= 0 && table < ((m.channels || {}).ai || []).length) || !(value in ct.values)) {
        node.warn('Einstellung abgelehnt: ' + JSON.stringify(msg.payload));
    } else if (gw.status !== 'online') {
        cfgMsg[key] = { txt: 'Gateway offline, nichts geschrieben', level: 'bad', ts: Date.now() };
    } else {
        mq.push({ topic: 'kbus/module/' + pos + '/reg/set',
                  payload: JSON.stringify({ table, register: ct.reg, value, unlock: true, id: 'cfgw' }) });
        cfgPend[key] = { value, ts: Date.now() };
        delete cfgMsg[key];
        node.log('Einstellung Pos. ' + pos + ' Kanal ' + (table + 1) + ': ' + ct.values[value]);
    }
}
// offene Schreibaufträge auswerten
for (const key of Object.keys(cfgPend)) {
    const [pos, table] = key.split('/');
    const pe = cfgPend[key];
    const res = (cfgRes[pos] || {})[table];
    const m = mods.find(x => String(x.position) === pos);
    const vals = (m && CFG_TYPES[m.typeCode] || CFG_TYPES[471]).values;
    if (res && res.ts >= pe.ts) {
        cfgMsg[key] = res.ok
            ? { txt: res.changed ? 'umgestellt auf ' + vals[pe.value] : 'war bereits ' + vals[pe.value], level: 'ok', ts: Date.now() }
            : { txt: 'nicht geschrieben: ' + (res.error || 'Fehler'), level: 'bad', ts: Date.now() };
        delete cfgPend[key];
    } else if (Date.now() - pe.ts > CFG_TIMEOUT) {
        cfgMsg[key] = { txt: 'keine Antwort: Gateway 3.5.1-reg1 mit REG_WRITE=1 installiert? (ANLEITUNG 8.5.1)', level: 'bad', ts: Date.now() };
        delete cfgPend[key];
    }
}
for (const key of Object.keys(cfgMsg)) if (Date.now() - cfgMsg[key].ts > CFG_MSG_KEEP) delete cfgMsg[key];
flow.set('modCfgPending', cfgPend);
flow.set('modCfgMsg', cfgMsg);
function cfgRows(m) {
    const ct = CFG_TYPES[m.typeCode];
    if (!ct) return null;
    return ((m.channels || {}).ai || []).map((n, t) => {
        const e = (modCfg[m.position] || {})[t];
        const key = m.position + '/' + t;
        const type = e ? (e.v & ct.mask) : null;
        return { n, table: t, type, typeText: type === null ? 'unbekannt' : (ct.values[type] || 'Wert ' + type),
                 raw: e ? '0x' + e.v.toString(16).toUpperCase().padStart(4, '0') : '',
                 busy: !!cfgPend[key], msg: cfgMsg[key] || null };
    });
}
const cfgOptions = (m) => CFG_TYPES[m.typeCode]
    ? Object.entries(CFG_TYPES[m.typeCode].values).map(([v, t]) => ({ v: Number(v), t })) : null;
const io = global.get('io') || {};
const hw = global.get('hw') || {};
let ref = flow.get('modRef', 'persist') || null;
const notes = flow.get('modNotes', 'persist') || {};

const sig = (m) => JSON.stringify({ t: m.typeCode, c: m.channels || {} });
const chText = (c) => ['di', 'do', 'ai', 'ao'].filter(k => Array.isArray(c[k]) && c[k].length)
    .map(k => k.toUpperCase() + ' ' + (c[k].length > 1 ? c[k][0] + '–' + c[k][c[k].length - 1] : c[k][0])).join(', ');

// ---- Aktionen vom Dashboard
if (msg.topic === 'setRef') {
    if (!mods.length) { node.warn('keine Modulliste vorhanden'); return null; }
    ref = { saved: new Date().toISOString(), modules: mods.map(m => ({ position: m.position, name: m.name, typeCode: m.typeCode, channels: m.channels || {} })) };
    flow.set('modRef', ref, 'persist');
} else if (msg.topic === 'clearRef') {
    ref = null;
    flow.set('modRef', null, 'persist');
} else if (msg.topic === 'note' && msg.payload && msg.payload.position) {
    notes[msg.payload.position] = String(msg.payload.text || '').slice(0, 60);
    flow.set('modNotes', notes, 'persist');
}

// ---- Abgleich mit der Referenz (nach Position)
const refBy = {};
if (ref && Array.isArray(ref.modules)) ref.modules.forEach(r => { refBy[r.position] = r; });
// 750-471 mit bekannter Signalart: Messwert statt Prozent
function unit471(m, n, raw) {
    if (m.typeCode !== 471) return null;
    const t = ((m.channels || {}).ai || []).indexOf(n);
    const e = (modCfg[m.position] || {})[t];
    const v = e ? conv471(e.v & 0x0F, raw) : null;
    return v ? raw + ' ≙ ' + v : null;
}
const rows = mods.map(m => {
    const c = m.channels || {};
    const r = refBy[m.position];
    let check = 'keine Referenz';
    if (ref) check = !r ? 'neu' : (sig(r) === sig(m) ? 'ok' : 'geändert');
    const isTemp = TEMP_TYPES.includes(m.typeCode);
    const isRtd = RTD_TYPES.includes(m.typeCode);
    const val = (arr, n) => (Array.isArray(arr) ? arr[n - 1] : undefined);
    return {
        position: m.position,
        name: m.name,
        typeCode: m.typeCode,
        order: /^75x-\d+$/.test(m.name || '') ? '750-' + m.name.slice(4) : '',
        kind: (m.typeCode & 0x8000) ? 'digital' : (chText(c) ? 'analog' : 'ohne Kanäle'),
        channels: chText(c) || '–',
        di: (c.di || []).map(n => ({ n, v: !!val(io.di, n) })),
        do: (c.do || []).map(n => ({ n, v: !!val(gw.do, n) })),
        ai: (c.ai || []).map(n => { const raw = val(io.ai, n); return { n, raw, txt: typeof raw !== 'number' ? '–'
                : isTemp ? (raw === 32767 || raw === -32768 ? 'Fühlerfehler'
                          : isRtd && raw >= RTD_OPEN ? 'Fühler fehlt / Drahtbruch (' + (raw / 10).toFixed(1) + ' °C)'
                          : (raw / 10).toFixed(1) + ' °C' + (isRtd ? ' ≙ ' + pt100Ohm(raw / 10).toFixed(2) + ' Ω (bei Pt100)' : ''))
                : unit471(m, n, raw) || raw + ' (' + (raw / 327.67).toFixed(1) + ' %)' }; }),
        ao: (c.ao || []).map(n => { let raw = val(gw.ao, n); if (raw > 32767) raw -= 65536;
                return { n, raw, txt: typeof raw !== 'number' ? '–' : raw + ' (' + (raw / 327.67).toFixed(1) + ' %)' }; }),
        diag: modDiag(m, gw.status === 'online'),
        cfg: cfgRows(m),
        cfgOptions: cfgOptions(m),
        note: notes[m.position] || '',
        check,
        refText: r && check === 'geändert' ? (r.name + ', ' + (chText(r.channels || {}) || 'ohne Kanäle')) : ''
    };
});
const missing = ref ? ref.modules.filter(r => !mods.some(m => m.position === r.position))
    .map(r => ({ position: r.position, name: r.name, channels: chText(r.channels || {}) || '–', note: notes[r.position] || '' })) : [];

const bad = rows.filter(r => r.check === 'neu' || r.check === 'geändert').length + missing.length;
let summary;
if (!mods.length) summary = { level: 'grey', text: 'Keine Modulliste vom Gateway (nur mit MQTT-Adapter / kbus-gateway verfügbar).' };
else if (!ref) summary = { level: 'grey', text: mods.length + ' Module erkannt. Noch keine Referenz gespeichert: Bestückung prüfen, dann „Als Referenz übernehmen“.' };
else if (!bad) summary = { level: 'ok', text: 'Erkannte Module entsprechen der Referenz (' + mods.length + ' Module).' };
else summary = { level: 'bad', text: bad + ' Abweichung(en) zur Referenz: Modulbestand prüfen!' };

const check = { ok: !ref || !mods.length || bad === 0, hasRef: !!ref, text: summary.text };
const old = global.get('hwCheck');
global.set('hwCheck', check);
if (!old || old.ok !== check.ok) {
    node.status(check.ok ? { fill: 'green', shape: 'dot', text: summary.text.slice(0, 50) } : { fill: 'red', shape: 'dot', text: summary.text.slice(0, 50) });
}

const diag = rows.filter(r => r.diag && r.diag.level === 'bad')
    .map(r => 'Pos. ' + r.position + (r.order ? ' ' + r.order : ' ' + r.name) + ': ' + r.diag.text);

const st = gw.stats || {};
const ios = global.get('ioState') || {};
return [{ topic: 'modules', payload: {
    time: new Date().toLocaleTimeString('de-DE'),
    gw: { status: gw.status || 'unbekannt', cycleTime: st.cycleTime, cycleDuration: st.cycleDuration,
          maxCycleDuration: st.maxCycleDuration, errors: st.errors, overruns: st.overruns,
          healthy: st.healthy, version: st.version, configversion: gw.configversion },
    io: { ok: !!ios.ok, aiOk: ios.aiOk !== false, error: ios.error || '' },
    hw, rows, missing, summary, diag,
    ref: ref ? { saved: ref.saved, count: ref.modules.length } : null
} }, mq.length ? mq : null];
