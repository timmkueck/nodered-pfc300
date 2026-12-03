// Ausgänge in einem KBUS-Zyklus setzen; jedes Schreiben zählt beim Gateway zugleich als
// Lebenszeichen für dessen Schreib-Watchdog (MQTT_WATCHDOG_S)
if (!Array.isArray(msg.payload)) return null;
if (msg.topic === 'ao') return { topic: 'kbus/ao/all/set', payload: JSON.stringify(msg.payload), qos: 0, retain: false };
return { topic: 'kbus/do/all/set', payload: JSON.stringify(msg.payload), qos: 0, retain: false };
