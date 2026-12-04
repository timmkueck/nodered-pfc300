// mqtt-kbus-gateway: kbus/di/<n>, kbus/ai/<n> (Rohwert 0..65535), kbus/status (online/offline),
// kbus/modules (Modulliste) -> Kanalzahlen automatisch in global.hw übernehmen,
// Modulliste, Bus-Statistik und Ausgangs-Rückmeldung für die Seite "Module" in global.gw
const io = global.get('io') || {};
const parts = msg.topic.split('/');            // ['kbus','di','3']
const gw = global.get('gw') || {};
if (msg.topic === 'kbus/status') {
    flow.set('gwOnline', String(msg.payload) === 'online');
    gw.status = String(msg.payload); gw.statusTs = Date.now(); global.set('gw', gw);
    return null;
}
if (msg.topic === 'kbus/bus/statistics') {
    try { gw.stats = JSON.parse(msg.payload); gw.statsTs = Date.now(); global.set('gw', gw); } catch (e) { }
    return null;
}
if (msg.topic === 'kbus/bus/configversion') { gw.configversion = Number(msg.payload); global.set('gw', gw); return null; }
if (msg.topic === 'kbus/do/all' || msg.topic === 'kbus/ao/all') {   // Rückmeldung: was am Modul anliegt
    try { gw[parts[1]] = JSON.parse(msg.payload); global.set('gw', gw); } catch (e) { }
    return null;
}
if (msg.topic === 'kbus/modules') {
    let mods;
    try { mods = JSON.parse(msg.payload); } catch (e) { return null; }
    if (!Array.isArray(mods)) return null;
    const hw = { DI: 0, DO: 0, AI: 0, AO: 0 };
    for (const m of mods) {
        const c = m.channels || {};
        for (const k of ['di', 'do', 'ai', 'ao']) {
            if (Array.isArray(c[k])) hw[k.toUpperCase()] = Math.max(hw[k.toUpperCase()], ...c[k]);
        }
    }
    global.set('modules', mods);
    global.set('hwAuto', true);                // Kanalzahlen kommen ab jetzt vom Gateway
    gw.modulesTs = Date.now(); global.set('gw', gw);
    const old = global.get('hw') || {};
    if (JSON.stringify(old) === JSON.stringify(hw)) return null;
    global.set('hw', hw);
    node.status({ fill: 'blue', shape: 'dot', text: `${mods.length} Module: ${hw.DI} DI, ${hw.DO} DO, ${hw.AI} AI, ${hw.AO} AO` });
    return null;
}
if (parts[1] === 'module' && parts[3] === 'reg' && parts[4] === 'value') {   // Antworten auf Registeranfragen
    let r;
    try { r = JSON.parse(msg.payload); } catch (e) { return null; }
    if (!r) return null;
    const pos = parts[2];
    // Einstellungen (Seite "Module"): 'cfg' = Register 32 gelesen, 'cfgw' = Antwort auf reg/set
    if (r.id === 'cfg' || r.id === 'cfgw') {
        const cfg = global.get('modCfg') || {};
        cfg[pos] = cfg[pos] || {};
        if (r.ok && typeof r.value === 'number') cfg[pos][r.table] = { v: r.value, ts: Date.now() };
        global.set('modCfg', cfg);
        if (r.id === 'cfgw') {
            const res = global.get('modCfgRes') || {};
            res[pos] = res[pos] || {};
            res[pos][r.table] = { ok: !!r.ok, error: r.error ? String(r.error) : '', before: r.before, value: r.value,
                                  changed: !!r.changed, ts: Date.now() };
            global.set('modCfgRes', res);
        }
        return null;
    }
    if (r.id !== 'st' || r.register !== 6) return null;
    const st = global.get('aoStatus') || {};
    st[pos] = st[pos] || {};
    st[pos][r.table] = r.ok ? { v: r.value, ts: Date.now() } : { err: String(r.error || 'Lesefehler'), ts: Date.now() };
    global.set('aoStatus', st);
    return null;
}
const n = parseInt(parts[2], 10);
if (parts[1] === 'ai' && parts[3] === 'status' && n >= 1) {   // Statusbyte des AI-Kanals (Register 6, vom Gateway, retained)
    const as = global.get('aiStatus') || [];
    as[n - 1] = Number(msg.payload);
    global.set('aiStatus', as);
    return null;
}
if (!(n >= 1) || parts.length !== 3) return null;   // z. B. kbus/di/all, kbus/do/3/set
const p = String(msg.payload);
if (parts[1] === 'di') {
    io.di = io.di || [];
    io.di[n - 1] = (p === 'true' || p === '1');
} else if (parts[1] === 'ai') {
    const v = Number(p);
    io.ai = io.ai || [];
    io.ai[n - 1] = v > 32767 ? v - 65536 : v;
}
global.set('io', io);
return null;
