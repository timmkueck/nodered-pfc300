// Ergänzung für /data/settings.js des Node-RED-Containers auf dem PFC300
// (auf dem PFC: /home/nodered/data/settings.js, siehe ANLEITUNG Abschnitt 9.2).
//
// Einfügen INNERHALB von module.exports = { ... }, z. B. direkt über der Zeile
//     //contextStorage: {
// Danach Container neu starten:  docker restart nodered
//
// "default" bleibt im RAM (schnell, für die 100-ms-Werte des I/O-Abbilds).
// "persist" schreibt auf die Datei unter /data/context/ und wird vom Flow für
// die Stromstoß-Zustände und die Modul-Referenz benutzt.
// flushInterval 5 = Änderungen spätestens nach 5 s auf dem eMMC. Geschrieben wird
// nur, wenn sich etwas geändert hat. Ein Stromstoß-Umschalten in den letzten 5 s
// vor einem Stromausfall kann verloren gehen.

    contextStorage: {
        default: { module: "memory" },
        persist: { module: "localfilesystem", config: { flushInterval: 5 } }
    },

// Optional, aber empfohlen: Editor mit Passwort schützen (Hash erzeugen mit
//   docker exec -it nodered node-red admin hash-pw ), dann:
//
//  adminAuth: {
//      type: "credentials",
//      users: [{ username: "admin", password: "<HASH>", permissions: "*" }]
//  },
