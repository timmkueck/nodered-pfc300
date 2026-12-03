// Antworten des Modbus-Servers ins globale Eingangsabbild 'io' übernehmen
const io = global.get('io') || {};
const data = Array.isArray(msg.payload) ? msg.payload : [];
if (msg.topic === 'di') {
    io.di = data.map(Boolean);
    io.diTs = Date.now();
} else if (msg.topic === 'ai') {
    io.ai = data.map(v => (v > 32767 ? v - 65536 : v));    // UINT16 → INT16
    io.aiTs = Date.now();
} else {
    return null;
}
global.set('io', io);
global.set('ioError', '');
return null;
