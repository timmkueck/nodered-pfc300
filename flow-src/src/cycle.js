// ===== Zyklus: Ausgänge sammeln, sicherer Zustand, an den I/O-Adapter senden (Takt 100 ms) =====
// liest:  global 'io'     {di:[bool], ai:[int], diTs, aiTs}   (vom I/O-Adapter)
//         global 'doReq'  { <node-id>: {ch, v:bool} }        (Bausteine "Ausgang DO", ODER je Kanal)
//         global 'aoReq'  { <node-id>: {ch, v:0..65535} }    (Bausteine "Ausgang AO", größter Wert je Kanal)
// schreibt: global 'ioState' {ok, aiOk, error} für die Seite "Module"
// Ausgang: {topic:'do', payload:[bool × hw.DO]} und {topic:'ao', payload:[0..65535 × hw.AO]}
//          bei Änderung sofort, sonst jede Sekunde (Lebenszeichen für den Watchdog des Gateways)
const STALE_MS = 500;          // Eingangsdaten älter als das → alle Ausgänge aus
const REFRESH_MS = 1000;

const now = Date.now();
const hw = global.get('hw') || { DI: 0, DO: 0, AI: 0, AO: 0 };
const io = global.get('io') || {};
const diOk = Array.isArray(io.di) && io.diTs > 0 && now - io.diTs < STALE_MS;
const aiOk = hw.AI === 0 || (Array.isArray(io.ai) && io.aiTs > 0 && now - io.aiTs < STALE_MS);

const doOut = new Array(hw.DO || 0).fill(false);
const doReq = global.get('doReq') || {};
for (const k of Object.keys(doReq)) {
    const r = doReq[k];
    if (r && r.v && r.ch >= 1 && r.ch <= doOut.length) doOut[r.ch - 1] = true;
}
const aoOut = new Array(hw.AO || 0).fill(0);
const aoReq = global.get('aoReq') || {};
for (const k of Object.keys(aoReq)) {
    const r = aoReq[k];
    if (r && r.ch >= 1 && r.ch <= aoOut.length) aoOut[r.ch - 1] = Math.max(aoOut[r.ch - 1], r.v);
}

// Sicherer Zustand: ohne gültige Eingangsdaten alle Ausgänge aus
if (!diOk) { doOut.fill(false); aoOut.fill(0); }

global.set('ioState', { ok: diOk, aiOk, error: global.get('ioError') || '' });

const last = context.get('last') || { key: '', aoKey: '', ts: 0 };
const key = doOut.map(b => b ? 1 : 0).join('');
const aoKey = aoOut.join(',');
const out = [];
if (key !== last.key || aoKey !== last.aoKey || now - last.ts >= REFRESH_MS) {
    if (doOut.length) out.push({ topic: 'do', payload: doOut });
    if (aoOut.length) out.push({ topic: 'ao', payload: aoOut });
    last.key = key; last.aoKey = aoKey; last.ts = now;
}
const statusKey = (diOk ? 'ok' : 'err') + key;
if (statusKey !== last.statusKey) {
    last.statusKey = statusKey;
    node.status(diOk ? { fill: 'green', shape: 'dot', text: 'läuft, DO ' + (key || '–') }
                     : { fill: 'red', shape: 'ring', text: 'keine I/O-Daten → Ausgänge aus' });
}
context.set('last', last);
return out.length ? [out] : null;
