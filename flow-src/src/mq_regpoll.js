// Diagnose der Analogausgangsmodule (z. B. 750-597, 750-564): Statusregister 6 je Kanal lesen.
// Der KBUS liefert den Status von AO-Modulen nicht im Prozessabbild, das Gateway liest ihn aber
// auf Anfrage per Registerkommunikation (nur lesend, eigener Thread, ca. 20 ms je Register).
// Pro Takt (250 ms) genau EINE Anfrage, reihum über alle AO-Kanäle: die Warteschlange des Gateways
// (max. 16) bleibt leer, jeder Kanal wird bei 12 AO etwa alle 3 s aktualisiert.
// Antwort kommt als kbus/module/<pos>/reg/value mit id 'st' und wird in "Eingänge + Modulliste" gespeichert.
if (!flow.get('gwOnline')) return null;
const mods = global.get('modules') || [];
const list = [];
for (const m of mods) {
    const ao = (m.channels && m.channels.ao) || [];
    for (let t = 0; t < ao.length; t++) list.push([m.position, t]);
}
if (!list.length) return null;
let i = (context.get('i') || 0) % list.length;
context.set('i', i + 1);
const [pos, table] = list[i];
return { topic: 'kbus/module/' + pos + '/reg/get', payload: JSON.stringify({ table, register: 6, id: 'st' }) };
