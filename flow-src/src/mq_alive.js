// MQTT liefert Eingänge nur bei Änderung. Gültig sind sie, solange Gateway "online"
// meldet und die Broker-Verbindung steht → dann Zeitstempel auffrischen.
if (msg.status) {                              // vom Status-Node der MQTT-Eingänge
    flow.set('mqttConnected', /connected/i.test(msg.status.text || '') && !/dis/i.test(msg.status.text || ''));
    return null;
}
const io = global.get('io') || {};
if (flow.get('gwOnline') && flow.get('mqttConnected')) {
    io.di = io.di || [];                       // auch ohne DI-Modul gültig
    io.ai = io.ai || [];
    io.diTs = Date.now();
    io.aiTs = Date.now();
    global.set('io', io);
    global.set('ioError', '');
} else {
    global.set('ioError', 'MQTT: Gateway offline oder Broker getrennt');
}
return null;
