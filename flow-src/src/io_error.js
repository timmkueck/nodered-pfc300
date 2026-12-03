// Fehler der I/O-Kommunikation fürs Dashboard merken. Die Logik schaltet die Ausgänge
// selbst ab, sobald die Eingangsdaten älter als 500 ms sind.
const e = (msg.error && msg.error.message) || String(msg.error || 'unbekannter Fehler');
global.set('ioError', e);
node.status({ fill: 'red', shape: 'ring', text: e.slice(0, 40) });
return null;
