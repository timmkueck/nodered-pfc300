// ===== Modulübersicht: erkannte KBUS-Module, Live-Werte, Abgleich mit gespeicherter Referenz =====
// Eingänge: topic 'tick' (jede Sekunde) | vom Dashboard: 'setRef', 'clearRef', 'note' {position, text}
// Speicher (Datei, 'persist'): modRef = Referenz-Modulliste, modNotes = Notizen/Bestellnummern je Position
// Ergebnis des Abgleichs zusätzlich in global.hwCheck (Hinweis auf der Hauptseite)
const TEMP_TYPES = [450, 451, 461, 464, 469, 498];     // Analogmodule mit 0,1 °C/Digit im Standardformat
const RTD_TYPES = [450, 451, 461, 464];                // Widerstandsfühler (Pt/Ni): offener Eingang = Bereichsende 850,0 °C
const RTD_OPEN = 8500;                                 // Rohwert ab dem „Fühler fehlt / Drahtbruch“ angezeigt wird

const mods = global.get('modules') || [];
const gw = global.get('gw') || {};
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
                          : (raw / 10).toFixed(1) + ' °C')
                : raw + ' (' + (raw / 327.67).toFixed(1) + ' %)' }; }),
        ao: (c.ao || []).map(n => { let raw = val(gw.ao, n); if (raw > 32767) raw -= 65536;
                return { n, raw, txt: typeof raw !== 'number' ? '–' : raw + ' (' + (raw / 327.67).toFixed(1) + ' %)' }; }),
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

const st = gw.stats || {};
const ios = global.get('ioState') || {};
return { topic: 'modules', payload: {
    time: new Date().toLocaleTimeString('de-DE'),
    gw: { status: gw.status || 'unbekannt', cycleTime: st.cycleTime, cycleDuration: st.cycleDuration,
          maxCycleDuration: st.maxCycleDuration, errors: st.errors, overruns: st.overruns,
          healthy: st.healthy, version: st.version, configversion: gw.configversion },
    io: { ok: !!ios.ok, aiOk: ios.aiOk !== false, error: ios.error || '' },
    hw, rows, missing, summary,
    ref: ref ? { saved: ref.saved, count: ref.modules.length } : null
} };
