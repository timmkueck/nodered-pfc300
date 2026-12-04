// Baustein "EGSE PUS": PUS-C-Schnittstelle (ECSS-E-ST-70-41C) für ein EGSE.
//
// Übertragung: TCP-Server, CCSDS-Space-Packets direkt hintereinander im Datenstrom
// (Paketgrenzen aus dem Längenfeld des Primärkopfs).
//
// Telekommandos (TC) von der Leitstelle:
//   - nur Kommandos aus der Kommandoliste des Bausteins (Service/Subservice, bei 8,1 die Funktions-ID)
//     und die eingebauten Services 17,1 / 3,5 / 3,6 / 3,27 werden angenommen
//   - je Kommando ein Ausgang: msg.topic = Kommandoname, msg.payload = Parameter {name: wert}
//   - Service 1: Annahme 1,1/1,2, Start 1,3/1,4, Ende 1,7/1,8 (Erfolgsberichte nur, wenn die
//     Quittungs-Kennung im TC gesetzt ist; Fehlberichte immer)
//   - Ausführungsende: sofort, oder erst wenn am Eingang eine Rückmeldung (Topic, Wert) eintrifft
// Telemetrie (TM) an die Leitstelle:
//   - Housekeeping 3,25 alle N s: Werte der angeschlossenen Blöcke (Eingang, msg.topic = Parametername)
//   - Ereignisse 5,1..5,4: msg.pusEvent = {id, severity 1..4, data: Buffer (optional)} am Eingang
//   - Verbindungstest 17,2 auf 17,1
module.exports = function (RED) {
    'use strict';
    const net = require('net');
    const P = require('./pus');

    const BUILTIN = { '17/1': 'Verbindungstest', '3/5': 'HK periodisch ein', '3/6': 'HK periodisch aus', '3/27': 'HK einmalig' };

    function PusEgse(cfg) {
        RED.nodes.createNode(this, cfg);
        const node = this;
        const apid = Number(cfg.apid) & 0x7ff;
        const crc = cfg.crc !== false;
        const destId = Number(cfg.destId) || 0;
        const timeCoarse = Math.min(4, Math.max(1, Number(cfg.timeCoarse) || 4));
        const timeFine = Math.min(3, Math.max(0, Number(cfg.timeFine) === 0 ? 0 : (Number(cfg.timeFine) || 2)));
        const epoch = cfg.epoch || '1958';
        const fidBytes = [1, 2, 4].includes(Number(cfg.fidBytes)) ? Number(cfg.fidBytes) : 2;
        const sidBytes = [1, 2, 4].includes(Number(cfg.sidBytes)) ? Number(cfg.sidBytes) : 2;
        const hkSid = Number(cfg.hkSid) || 1;
        const hkPeriod = Math.max(0, Number(cfg.hkPeriod) || 0);
        const log = !!cfg.log;
        const port = Number(cfg.port) || 10025;
        const host = (cfg.host || '').trim() || '0.0.0.0';

        // ---- Kommandoliste
        const cmds = [];
        const byKey = {};
        (cfg.commands || []).forEach((c, i) => {
            let params;
            try { params = P.parseParams(c.params); } catch (e) { node.error('Kommando "' + c.name + '": ' + e.message); return; }
            const st = Number(c.st), sst = Number(c.sst);
            const isFn = st === 8 && sst === 1;
            const key = st + '/' + sst + (isFn ? '/' + Number(c.fid) : '');
            if (BUILTIN[st + '/' + sst]) { node.error('Kommando "' + c.name + '": ' + st + ',' + sst + ' ist eingebaut, Eintrag ignoriert'); return; }
            if (byKey[key]) { node.error('Kommando "' + c.name + '": ' + key + ' doppelt, Eintrag ignoriert'); return; }
            const cmd = { idx: i, name: String(c.name || key), st, sst, isFn, fid: Number(c.fid) || 0, params,
                          doneTopic: String(c.doneTopic || '').trim(), doneValue: String(c.doneValue === undefined ? '' : c.doneValue).trim(),
                          timeout: Math.max(0.1, Number(c.timeout) || 10) };
            cmds[i] = cmd;
            byKey[key] = cmd;
        });
        // ---- Housekeeping-Struktur (Reihenfolge = Reihenfolge im Bericht)
        let hkParams = [];
        try {
            hkParams = (cfg.hk || []).map(h => ({ name: String(h.name || '').trim(), type: h.type, def: Number(h.def) || 0 }))
                .filter(h => h.name);
            hkParams.forEach(h => { if (!P.TYPES[h.type]) throw new Error('Typ "' + h.type + '" bei ' + h.name); });
        } catch (e) { node.error('Housekeeping: ' + e.message); hkParams = []; }
        const hkValues = {};
        let hkOn = cfg.hkEnabled !== false && hkPeriod > 0;

        // ---- Zähler
        let tmSeq = 0;
        const msgCnt = {};
        const stats = { tc: 0, tm: 0, rej: 0 };
        const pending = {};                     // Kommandoname -> {reqId, sourceId, ack, timer}
        const clients = new Set();

        function status() {
            const n = clients.size;
            node.status({ fill: n ? 'green' : 'yellow', shape: n ? 'dot' : 'ring',
                          text: 'Port ' + port + ' · ' + n + ' Verbindung' + (n === 1 ? '' : 'en') + ' · TC ' + stats.tc +
                                (stats.rej ? ' (' + stats.rej + ' abgelehnt)' : '') + ' · TM ' + stats.tm + (hkOn ? '' : ' · HK aus') });
        }

        function sendTm(service, subtype, data, dest) {
            if (!clients.size) return;
            const k = service + '/' + subtype;
            msgCnt[k] = ((msgCnt[k] || 0) + 1) & 0xffff;
            const pkt = P.encodeTm({ apid, seq: tmSeq, service, subtype, msgCounter: msgCnt[k], destId: dest === undefined ? destId : dest,
                                     time: P.cuc(Date.now(), epoch, timeCoarse, timeFine), data, crc });
            tmSeq = (tmSeq + 1) & 0x3fff;
            for (const s of clients) s.write(pkt);
            stats.tm++;
            if (log) node.log('TM ' + service + ',' + subtype + ' ' + pkt.toString('hex'));
        }
        const failData = (reqId, code) => Buffer.concat([reqId, P.writeUIntN(code, 2)]);
        function report(kind, tc, code) {          // kind: accept | start | complete
            const st = { accept: [1, 2, P.ACK.accept], start: [3, 4, P.ACK.start], complete: [7, 8, P.ACK.complete] }[kind];
            if (code) { sendTm(1, st[1], failData(tc.reqId, code), tc.sourceId); stats.rej += kind === 'accept' ? 1 : 0; }
            else if (tc.ack & st[2]) sendTm(1, st[0], Buffer.from(tc.reqId), tc.sourceId);
        }

        function hkReport() {
            const vals = {};
            for (const h of hkParams) vals[h.name] = hkValues[h.name] !== undefined ? hkValues[h.name] : h.def;
            sendTm(3, 25, Buffer.concat([P.writeUIntN(hkSid, sidBytes), P.encodeValues(hkParams, vals)]));
        }
        const hkTimer = hkPeriod > 0 ? setInterval(() => { if (hkOn) hkReport(); }, hkPeriod * 1000) : null;

        // ---- eingebaute Services
        function builtin(tc) {
            const k = tc.service + '/' + tc.subtype;
            if (k === '17/1') {
                if (tc.data.length) return report('accept', tc, P.FAIL.LENGTH);
                report('accept', tc); report('start', tc);
                sendTm(17, 2, Buffer.alloc(0), tc.sourceId);
                return report('complete', tc);
            }
            // 3,5 / 3,6 / 3,27: N (1 Byte) + N Struktur-IDs
            const n = tc.data.length >= 1 ? tc.data[0] : -1;
            if (n < 0 || tc.data.length !== 1 + n * sidBytes) return report('accept', tc, P.FAIL.LENGTH);
            const sids = [];
            for (let i = 0; i < n; i++) sids.push(P.readUIntN(tc.data, 1 + i * sidBytes, sidBytes));
            if (sids.some(s => s !== hkSid)) return report('accept', tc, P.FAIL.PARAMETER);
            report('accept', tc); report('start', tc);
            if (k === '3/5') { if (hkPeriod > 0) hkOn = true; }
            else if (k === '3/6') hkOn = false;
            else for (let i = 0; i < n; i++) hkReport();
            report('complete', tc);
            status();
        }

        // ---- Kommandos aus der Liste
        function finish(cmd, code) {
            const p = pending[cmd.name];
            if (!p) return;
            clearTimeout(p.timer);
            delete pending[cmd.name];
            report('complete', p, code);
        }
        function command(tc) {
            let cmd, off = 0;
            if (tc.service === 8 && tc.subtype === 1) {
                if (tc.data.length < fidBytes) return report('accept', tc, P.FAIL.LENGTH);
                const fid = P.readUIntN(tc.data, 0, fidBytes);
                cmd = byKey['8/1/' + fid];
                if (!cmd) return report('accept', tc, P.FAIL.UNKNOWN_FUNCTION);
                off = fidBytes;
            } else {
                cmd = byKey[tc.service + '/' + tc.subtype];
                if (!cmd) return report('accept', tc, P.FAIL.UNKNOWN_SERVICE);
            }
            if (tc.data.length - off !== P.sizeOf(cmd.params)) return report('accept', tc, P.FAIL.LENGTH);
            const values = P.decodeValues(cmd.params, tc.data, off);
            report('accept', tc);
            if (pending[cmd.name]) return report('start', tc, P.FAIL.BUSY);
            report('start', tc);
            const out = [];
            out[cmd.idx] = { topic: cmd.name, payload: values,
                             pus: { apid: tc.apid, seq: tc.seq, service: tc.service, subtype: tc.subtype, sourceId: tc.sourceId,
                                    fid: cmd.isFn ? cmd.fid : undefined } };
            node.send(out);
            if (!cmd.doneTopic) return report('complete', tc);
            pending[cmd.name] = { reqId: Buffer.from(tc.reqId), sourceId: tc.sourceId, ack: tc.ack,
                                  timer: setTimeout(() => finish(cmd, P.FAIL.TIMEOUT), cmd.timeout * 1000) };
        }

        function onPacket(pkt) {
            stats.tc++;
            const tc = P.decodeTc(pkt, { apid, crc });
            if (log) node.log('TC ' + pkt.toString('hex') + (tc.ok ? '' : ' -> abgelehnt, Code ' + tc.code));
            if (!tc.ok) {
                if (tc.reqId) report('accept', { reqId: tc.reqId, sourceId: tc.sourceId || 0, ack: 0 }, tc.code);
                else stats.rej++;
                return status();
            }
            if (BUILTIN[tc.service + '/' + tc.subtype]) builtin(tc); else command(tc);
            status();
        }

        // ---- TCP-Server
        const server = net.createServer((sock) => {
            clients.add(sock);
            sock.setNoDelay(true);
            let buf = Buffer.alloc(0);
            node.log('Verbindung von ' + sock.remoteAddress + ':' + sock.remotePort);
            status();
            sock.on('data', (d) => {
                buf = Buffer.concat([buf, d]);
                if (buf.length > 70000) { node.warn('Datenstrom ohne gültige Paketgrenzen verworfen'); buf = Buffer.alloc(0); return; }
                const r = P.splitStream(buf);
                buf = Buffer.from(r.rest);
                r.packets.forEach(onPacket);
            });
            const gone = () => { clients.delete(sock); status(); };
            sock.on('close', gone);
            sock.on('error', (e) => { node.warn('Verbindung: ' + e.message); gone(); });
        });
        server.on('error', (e) => { node.error('TCP-Port ' + port + ': ' + e.message); node.status({ fill: 'red', shape: 'dot', text: 'Port ' + port + ': ' + e.code }); });
        server.listen(port, host, status);

        // ---- Eingang: Telemetriewerte, Rückmeldungen, Ereignisse
        node.on('input', (msg, send, done) => {
            if (msg.pusEvent && typeof msg.pusEvent === 'object') {
                const sev = Math.min(4, Math.max(1, Number(msg.pusEvent.severity) || 1));
                const data = Buffer.isBuffer(msg.pusEvent.data) ? msg.pusEvent.data : Buffer.alloc(0);
                sendTm(5, sev, Buffer.concat([P.writeUIntN(Number(msg.pusEvent.id) || 0, 2), data]));
            } else if (msg.topic !== undefined) {
                const t = String(msg.topic);
                if (hkParams.some(h => h.name === t)) {
                    hkValues[t] = typeof msg.payload === 'boolean' ? msg.payload : (msg.payload === null ? undefined : msg.payload);
                }
                for (const cmd of cmds) {
                    if (!cmd || !pending[cmd.name] || cmd.doneTopic !== t) continue;
                    const want = cmd.doneValue;
                    const ok = want === '' ? true
                        : (want === 'true' || want === 'false') ? P.truthy(msg.payload) === (want === 'true')
                        : (!isNaN(Number(want)) && want !== '') ? Number(msg.payload) === Number(want)
                        : String(msg.payload) === want;
                    if (ok) finish(cmd);
                }
            }
            if (done) done();
        });

        node.on('close', (removed, done) => {
            if (hkTimer) clearInterval(hkTimer);
            for (const k of Object.keys(pending)) clearTimeout(pending[k].timer);
            for (const s of clients) s.destroy();
            server.close(() => done());
        });
    }
    RED.nodes.registerType('pus-egse', PusEgse);
};
