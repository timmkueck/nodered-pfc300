// Anwender-LEDs U1..U6: Befehle der Bausteine "LED U1–U6" (global.ledReq) an den LED-Dienst
// pfc-led senden: bei Änderung sofort, sonst alle 5 s (der Dienst schaltet ohne Lebenszeichen ab).
const REFRESH_MS = 5000;
const req = global.get('ledReq') || {};
const last = context.get('last') || {};
const now = Date.now();
const out = [];
for (const u of Object.keys(req)) {
    const l = last[u] || {};
    if (req[u] !== l.cmd || now - (l.ts || 0) >= REFRESH_MS) {
        out.push({ topic: 'pfc/led/' + u + '/set', payload: req[u], qos: 0, retain: false });
        last[u] = { cmd: req[u], ts: now };
    }
}
context.set('last', last);
return out.length ? [out] : null;
