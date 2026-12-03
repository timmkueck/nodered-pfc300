// ===== Hardware-Einstellungen =====
// Anzahl der Kanäle je Klasse, gezählt von links nach rechts wie im CODESYS-E/A-Abbild.
// MQTT-Adapter (kbus-gateway): Die Werte werden nach dem Start AUTOMATISCH aus kbus/modules
// übernommen. Diese Zahlen gelten nur bis dahin bzw. für den Modbus-Adapter.
// Bausteine mit Kanalnummern außerhalb dieser Werte zeigen einen Fehler an.
// Hat der MQTT-Adapter die Kanalzahlen schon aus kbus/modules übernommen, NICHT überschreiben
// (beim Start kann die Modulliste vor diesem Node eintreffen).
if (!global.get('hwAuto')) global.set('hw', {
    DI: 16,   // Digitaleingänge
    DO: 16,   // Digitalausgänge  (Modbus: so viele Coils werden geschrieben)
    AI: 4,    // Analogeingänge
    AO: 0     // Analogausgänge   (Bausteine "Ausgang AO")
});
return null;
