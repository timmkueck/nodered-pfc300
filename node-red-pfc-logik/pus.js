// PUS-C (ECSS-E-ST-70-41C) und CCSDS Space Packet (CCSDS 133.0-B): Kodieren/Dekodieren.
// Ohne Node-RED nutzbar (Tests). Alle Mehrbyte-Felder big endian.
//
//  Primärkopf (6 Byte): Version 3 Bit (=0) | Typ 1 Bit (TM 0, TC 1) | Sekundärkopf-Kennung 1 Bit (=1) |
//                       APID 11 Bit | Sequenz-Kennung 2 Bit (=3, ungeteilt) | Zähler 14 Bit | Datenlänge 16 Bit (= Bytes ab Byte 6, minus 1)
//  TC-Sekundärkopf (5 Byte): PUS-Version 4 Bit (=2) | Quittungs-Kennungen 4 Bit (Annahme, Start, Fortschritt, Ende) |
//                       Service 8 | Subservice 8 | Quell-ID 16
//  TM-Sekundärkopf (7 Byte + Zeit): PUS-Version 4 Bit (=2) | Zeitreferenz-Status 4 Bit | Service 8 | Subservice 8 |
//                       Nachrichtenzähler 16 | Ziel-ID 16 | Bordzeit (CUC)
//  Paketfehlerkontrolle (optional, 2 Byte): CRC-16-CCITT, Polynom 0x1021, Startwert 0xFFFF (ECSS-E-ST-70-41C, Anhang B)
'use strict';

const PUS_VERSION = 2;
const ACK = { accept: 8, start: 4, progress: 2, complete: 1 };

// Fehlercodes der Ablehnungsberichte (missionsspezifisch; hier festgelegt, in der Anleitung dokumentiert)
const FAIL = {
    ILLEGAL_PACKET: 1,     // Version/Typ/Sekundärkopf-Kennung falsch
    ILLEGAL_APID: 2,
    LENGTH: 3,             // Länge passt nicht zum Paket oder zu den Parametern
    CRC: 4,
    PUS_VERSION: 5,
    UNKNOWN_SERVICE: 6,    // Service/Subservice nicht in der Kommandoliste
    UNKNOWN_FUNCTION: 7,   // Funktions-ID (Service 8) nicht in der Kommandoliste
    PARAMETER: 8,          // Parameterwert unzulässig (z. B. unbekannte Struktur-ID)
    BUSY: 9,               // gleiches Kommando wird noch ausgeführt
    TIMEOUT: 10,           // Ausführungsende nicht innerhalb der Zeit gemeldet
    REFUSED: 11            // Ausführung vom Schaltbild als fehlgeschlagen gemeldet
};

const TYPES = {
    uint8: [1, (b, o) => b.readUInt8(o), (b, o, v) => b.writeUInt8(clampInt(v, 0, 0xff), o)],
    uint16: [2, (b, o) => b.readUInt16BE(o), (b, o, v) => b.writeUInt16BE(clampInt(v, 0, 0xffff), o)],
    uint32: [4, (b, o) => b.readUInt32BE(o), (b, o, v) => b.writeUInt32BE(clampInt(v, 0, 0xffffffff), o)],
    int8: [1, (b, o) => b.readInt8(o), (b, o, v) => b.writeInt8(clampInt(v, -0x80, 0x7f), o)],
    int16: [2, (b, o) => b.readInt16BE(o), (b, o, v) => b.writeInt16BE(clampInt(v, -0x8000, 0x7fff), o)],
    int32: [4, (b, o) => b.readInt32BE(o), (b, o, v) => b.writeInt32BE(clampInt(v, -0x80000000, 0x7fffffff), o)],
    float32: [4, (b, o) => b.readFloatBE(o), (b, o, v) => b.writeFloatBE(num(v), o)],
    float64: [8, (b, o) => b.readDoubleBE(o), (b, o, v) => b.writeDoubleBE(num(v), o)],
    bool: [1, (b, o) => b.readUInt8(o) !== 0, (b, o, v) => b.writeUInt8(truthy(v) ? 1 : 0, o)]
};
function num(v) { const n = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v); return Number.isFinite(n) ? n : 0; }
function clampInt(v, lo, hi) { return Math.min(hi, Math.max(lo, Math.round(num(v)))); }
function truthy(v) { return v === true || v === 1 || v === 'true' || v === '1' || v === 'on' || (typeof v === 'number' && v !== 0); }

// "name:typ, name:typ" -> [{name, type}]
function parseParams(text) {
    const out = [];
    for (const part of String(text || '').split(',')) {
        const p = part.trim();
        if (!p) continue;
        const [name, type] = p.split(':').map(s => s.trim());
        if (!name || !TYPES[type]) throw new Error('Parameter "' + p + '": erwartet name:typ mit typ = ' + Object.keys(TYPES).join(', '));
        out.push({ name, type });
    }
    return out;
}
const sizeOf = (params) => params.reduce((s, p) => s + TYPES[p.type][0], 0);

function decodeValues(params, buf, off) {
    const v = {};
    for (const p of params) { v[p.name] = TYPES[p.type][1](buf, off); off += TYPES[p.type][0]; }
    return v;
}
function encodeValues(params, values) {
    const b = Buffer.alloc(sizeOf(params));
    let o = 0;
    for (const p of params) { TYPES[p.type][2](b, o, values[p.name]); o += TYPES[p.type][0]; }
    return b;
}
function writeUIntN(v, n) {          // 1, 2 oder 4 Byte
    const b = Buffer.alloc(n);
    if (n === 1) b.writeUInt8(v & 0xff); else if (n === 2) b.writeUInt16BE(v & 0xffff); else b.writeUInt32BE(v >>> 0);
    return b;
}
function readUIntN(b, o, n) { return n === 1 ? b.readUInt8(o) : n === 2 ? b.readUInt16BE(o) : b.readUInt32BE(o); }

function crc16(buf, start = 0, end = buf.length) {
    let crc = 0xffff;
    for (let i = start; i < end; i++) {
        crc ^= buf[i] << 8;
        for (let k = 0; k < 8; k++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc;
}

// CUC-Zeit: coarse Sekunden seit Epoche (coarseBytes), fine = Bruchteil (fineBytes, Einheit 2^-8·fineBytes s)
const EPOCHS = { '1958': Date.UTC(1958, 0, 1), '2000': Date.UTC(2000, 0, 1), '1970': 0 };   // UTC, ohne Schaltsekunden
function cuc(ms, epoch, coarseBytes, fineBytes) {
    const t = (ms - (EPOCHS[epoch] !== undefined ? EPOCHS[epoch] : 0)) / 1000;
    const coarse = Math.floor(t);
    const fine = Math.floor((t - coarse) * Math.pow(2, 8 * fineBytes));
    const b = Buffer.alloc(coarseBytes + fineBytes);
    for (let i = coarseBytes - 1, c = coarse; i >= 0; i--) { b[i] = c % 256; c = Math.floor(c / 256); }
    for (let i = fineBytes - 1, f = fine; i >= 0; i--) { b[coarseBytes + i] = f & 0xff; f >>>= 8; }
    return b;
}

// TM-Paket bauen. o = {apid, seq, service, subtype, msgCounter, destId, time (Buffer), data (Buffer), crc (bool)}
function encodeTm(o) {
    const data = o.data || Buffer.alloc(0);
    const sec = Buffer.alloc(7);
    sec[0] = (PUS_VERSION << 4) | ((o.timeRef || 0) & 0x0f);
    sec[1] = o.service; sec[2] = o.subtype;
    sec.writeUInt16BE(o.msgCounter & 0xffff, 3);
    sec.writeUInt16BE(o.destId & 0xffff, 5);
    const body = Buffer.concat([sec, o.time || Buffer.alloc(0), data]);
    const len = body.length + (o.crc ? 2 : 0);
    const ph = Buffer.alloc(6);
    ph.writeUInt16BE((0 << 13) | (0 << 12) | (1 << 11) | (o.apid & 0x7ff), 0);
    ph.writeUInt16BE((3 << 14) | (o.seq & 0x3fff), 2);
    ph.writeUInt16BE(len - 1, 4);
    let pkt = Buffer.concat([ph, body]);
    if (o.crc) { const c = Buffer.alloc(2); c.writeUInt16BE(crc16(pkt)); pkt = Buffer.concat([pkt, c]); }
    return pkt;
}

// TC-Paket bauen (für Tests und Simulator). o = {apid, seq, ack, service, subtype, sourceId, data, crc}
function encodeTc(o) {
    const data = o.data || Buffer.alloc(0);
    const sec = Buffer.from([(PUS_VERSION << 4) | ((o.ack === undefined ? 0x0f : o.ack) & 0x0f), o.service, o.subtype, 0, 0]);
    sec.writeUInt16BE((o.sourceId || 0) & 0xffff, 3);
    const body = Buffer.concat([sec, data]);
    const len = body.length + (o.crc === false ? 0 : 2);
    const ph = Buffer.alloc(6);
    ph.writeUInt16BE((0 << 13) | (1 << 12) | (1 << 11) | (o.apid & 0x7ff), 0);
    ph.writeUInt16BE((3 << 14) | ((o.seq || 0) & 0x3fff), 2);
    ph.writeUInt16BE(len - 1, 4);
    let pkt = Buffer.concat([ph, body]);
    if (o.crc !== false) { const c = Buffer.alloc(2); c.writeUInt16BE(crc16(pkt)); pkt = Buffer.concat([pkt, c]); }
    return pkt;
}

// TC-Kopf prüfen und zerlegen. Ergebnis: {ok:true, ...} oder {ok:false, code, reqId?, sourceId?}
function decodeTc(pkt, cfg) {
    if (pkt.length < 4) return { ok: false, code: FAIL.LENGTH };
    const reqId = pkt.subarray(0, 4);                   // Request-ID = Paketkennung + Sequenzsteuerung
    const w0 = pkt.readUInt16BE(0), w1 = pkt.readUInt16BE(2);
    const base = { reqId, apid: w0 & 0x7ff, seq: w1 & 0x3fff };
    const minLen = 6 + 5 + (cfg.crc ? 2 : 0);
    if ((w0 >> 13) !== 0 || ((w0 >> 12) & 1) !== 1 || ((w0 >> 11) & 1) !== 1) return Object.assign(base, { ok: false, code: FAIL.ILLEGAL_PACKET });
    if (pkt.length < minLen || pkt.readUInt16BE(4) + 7 !== pkt.length) return Object.assign(base, { ok: false, code: FAIL.LENGTH });
    const sourceId = pkt.readUInt16BE(9);
    base.sourceId = sourceId;
    if (base.apid !== cfg.apid) return Object.assign(base, { ok: false, code: FAIL.ILLEGAL_APID });
    if (cfg.crc && crc16(pkt, 0, pkt.length - 2) !== pkt.readUInt16BE(pkt.length - 2)) return Object.assign(base, { ok: false, code: FAIL.CRC });
    if ((pkt[6] >> 4) !== PUS_VERSION) return Object.assign(base, { ok: false, code: FAIL.PUS_VERSION });
    return Object.assign(base, { ok: true, ack: pkt[6] & 0x0f, service: pkt[7], subtype: pkt[8],
                                 data: pkt.subarray(11, pkt.length - (cfg.crc ? 2 : 0)) });
}

// TM-Paket zerlegen (für Tests und Simulator)
function decodeTm(pkt, cfg) {
    const w0 = pkt.readUInt16BE(0);
    const timeLen = cfg.timeCoarse + cfg.timeFine;
    const end = pkt.length - (cfg.crc ? 2 : 0);
    return { type: (w0 >> 12) & 1, apid: w0 & 0x7ff, seq: pkt.readUInt16BE(2) & 0x3fff,
             pusVersion: pkt[6] >> 4, service: pkt[7], subtype: pkt[8], msgCounter: pkt.readUInt16BE(9),
             destId: pkt.readUInt16BE(11), time: pkt.subarray(13, 13 + timeLen), data: pkt.subarray(13 + timeLen, end),
             crcOk: !cfg.crc || crc16(pkt, 0, end) === pkt.readUInt16BE(end) };
}

// Datenstrom -> ganze Pakete (Länge aus dem Primärkopf). Gibt {packets, rest} zurück.
function splitStream(buf) {
    const packets = [];
    let o = 0;
    while (buf.length - o >= 6) {
        const total = buf.readUInt16BE(o + 4) + 7;
        if (buf.length - o < total) break;
        packets.push(buf.subarray(o, o + total));
        o += total;
    }
    return { packets, rest: buf.subarray(o) };
}

module.exports = { PUS_VERSION, ACK, FAIL, TYPES, parseParams, sizeOf, decodeValues, encodeValues, writeUIntN, readUIntN,
                   crc16, cuc, EPOCHS, encodeTm, encodeTc, decodeTc, decodeTm, splitStream, truthy };
