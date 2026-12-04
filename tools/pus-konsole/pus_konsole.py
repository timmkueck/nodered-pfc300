#!/usr/bin/env python3
"""PUS-Konsole: Telekommandos an den Baustein "EGSE PUS" senden und Telemetrie anzeigen.

Kleine Test-Leitstelle für den Laptop, nur Python 3 (keine Zusatzpakete). Startet einen lokalen
Webserver mit Bedienoberfläche und hält eine TCP-Verbindung zum EGSE-Baustein auf dem PFC.
Die Kommandoliste, APID, CRC, Zeitformat und Housekeeping-Struktur liest sie direkt aus dem
Node-RED-Flow des PFC (Admin-API GET /flows), sie passen also immer zum Baustein.

    python3 pus_konsole.py --pfc 192.168.1.17
    -> Browser: http://127.0.0.1:8765

Optionen: --port (TCP-Port des Bausteins, Standard: aus dem Flow bzw. 10025), --nodered (Port des
Node-RED-Editors, 1880), --listen (Adresse:Port der Oberfläche, 127.0.0.1:8765), --source-id (Quell-ID der TC, 1).
"""
import argparse
import json
import socket
import struct
import threading
import time
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ---------------------------------------------------------------- PUS-C / CCSDS (wie pus.js)
TYPES = {'uint8': 'B', 'uint16': 'H', 'uint32': 'I', 'int8': 'b', 'int16': 'h', 'int32': 'i',
         'float32': 'f', 'float64': 'd', 'bool': 'B'}
FAIL = {1: 'Paketkopf ungültig', 2: 'falscher APID', 3: 'Länge', 4: 'CRC-Fehler', 5: 'PUS-Version',
        6: 'Service unbekannt', 7: 'Funktions-ID unbekannt', 8: 'Parameter unzulässig', 9: 'Kommando läuft noch',
        10: 'Zeitlimit Ausführungsende', 11: 'Ausführung abgelehnt'}
REPORT = {1: 'Annahme OK', 2: 'Annahme ABGELEHNT', 3: 'Start OK', 4: 'Start ABGELEHNT', 5: 'Fortschritt',
          6: 'Fortschritt FEHLER', 7: 'Ausführung beendet', 8: 'Ausführung FEHLGESCHLAGEN'}
EPOCHS = {'1958': datetime(1958, 1, 1, tzinfo=timezone.utc), '2000': datetime(2000, 1, 1, tzinfo=timezone.utc),
          '1970': datetime(1970, 1, 1, tzinfo=timezone.utc)}


def crc16(b):
    crc = 0xFFFF
    for x in b:
        crc ^= x << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def parse_params(text):
    out = []
    for p in str(text or '').split(','):
        p = p.strip()
        if not p:
            continue
        name, typ = [s.strip() for s in p.split(':')]
        out.append((name, typ))
    return out


def encode_values(params, values):
    b = b''
    for name, typ in params:
        v = values.get(name, 0)
        if typ == 'bool':
            v = 1 if v in (True, 1, '1', 'true', 'on') else 0
        elif typ.startswith('float'):
            v = float(v)
        else:
            v = int(float(v))
        b += struct.pack('>' + TYPES[typ], v)
    return b


def decode_values(params, data, off=0):
    vals = {}
    for name, typ in params:
        fmt = '>' + TYPES[typ]
        n = struct.calcsize(fmt)
        if off + n > len(data):
            vals[name] = None
            continue
        v = struct.unpack_from(fmt, data, off)[0]
        vals[name] = bool(v) if typ == 'bool' else (round(v, 4) if typ.startswith('float') else v)
        off += n
    return vals


def uint_n(v, n):
    return int(v).to_bytes(n, 'big')


def encode_tc(apid, seq, service, subtype, source_id, data, ack=0xF, crc=True):
    sec = bytes([(2 << 4) | (ack & 0xF), service, subtype]) + struct.pack('>H', source_id)
    body = sec + data
    ln = len(body) + (2 if crc else 0)
    ph = struct.pack('>HHH', (1 << 12) | (1 << 11) | (apid & 0x7FF), (3 << 14) | (seq & 0x3FFF), ln - 1)
    pkt = ph + body
    return pkt + struct.pack('>H', crc16(pkt)) if crc else pkt


# ---------------------------------------------------------------- Zustand
class Konsole:
    def __init__(self, args):
        self.args = args
        self.lock = threading.Lock()
        self.cfg = None
        self.cfg_error = ''
        self.sock = None
        self.connected = False
        self.conn_info = 'nicht verbunden'
        self.tm = []              # Einträge {i, t, st, sst, text, level, raw}
        self.tm_i = 0
        self.hk = {}
        self.hk_ts = None
        self.seq = 0
        self.sent = {}            # seq -> Name
        self.load_config()
        threading.Thread(target=self.tcp_loop, daemon=True).start()

    def load_config(self):
        url = 'http://%s:%d/flows' % (self.args.pfc, self.args.nodered)
        try:
            req = urllib.request.Request(url, headers={'Node-RED-API-Version': 'v1'})
            flows = json.load(urllib.request.urlopen(req, timeout=5))
            nodes = [n for n in flows if n.get('type') == 'pus-egse']
            if self.args.port:
                nodes = [n for n in nodes if int(n.get('port') or 0) == self.args.port] or nodes
            if not nodes:
                raise RuntimeError('kein Baustein "EGSE PUS" im Flow gefunden')
            n = nodes[0]
            tabs = {t['id']: t.get('label') for t in flows if t.get('type') == 'tab'}
            cmds = []
            for c in n.get('commands') or []:
                cmds.append({'name': c['name'], 'st': int(c['st']), 'sst': int(c['sst']),
                             'fid': int(c['fid']) if str(c.get('fid', '')).strip() != '' else None,
                             'params': parse_params(c.get('params')), 'done': c.get('doneTopic') or ''})
            cfg = {'name': n.get('name') or 'EGSE PUS', 'tab': tabs.get(n.get('z'), ''), 'port': int(n.get('port') or 10025),
                   'apid': int(n.get('apid') or 0), 'crc': n.get('crc') is not False, 'epoch': n.get('epoch') or '1958',
                   'timeCoarse': int(n.get('timeCoarse') or 4), 'timeFine': int(n.get('timeFine') if n.get('timeFine') is not None else 2),
                   'fidBytes': int(n.get('fidBytes') or 2), 'sidBytes': int(n.get('sidBytes') or 2), 'hkSid': int(n.get('hkSid') or 1),
                   'hk': [(h['name'], h['type']) for h in (n.get('hk') or []) if h.get('name')], 'commands': cmds,
                   'others': len(nodes) - 1}
            with self.lock:
                old_port = self.cfg and self.cfg['port']
                self.cfg, self.cfg_error = cfg, ''
            if old_port and old_port != cfg['port'] and self.sock:
                self.sock.close()
        except Exception as e:     # noqa: BLE001 - Anzeige in der Oberfläche
            self.cfg_error = 'Konfiguration nicht lesbar (%s): %s' % (url, e)

    def log(self, st, sst, text, level='', raw=b''):
        with self.lock:
            self.tm_i += 1
            self.tm.append({'i': self.tm_i, 't': datetime.now().strftime('%H:%M:%S.%f')[:-3], 'st': st, 'sst': sst,
                            'text': text, 'level': level, 'raw': raw.hex()})
            del self.tm[:-500]

    # ---- TCP
    def tcp_loop(self):
        while True:
            cfg = self.cfg
            if not cfg:
                time.sleep(2)
                self.load_config()
                continue
            port = cfg['port']
            try:
                s = socket.create_connection((self.args.pfc, port), timeout=5)
                s.settimeout(None)
                self.sock, self.connected = s, True
                self.conn_info = 'verbunden mit %s:%d' % (self.args.pfc, port)
                self.log('', '', 'Verbindung aufgebaut (%s:%d)' % (self.args.pfc, port), 'ok')
                buf = b''
                while True:
                    d = s.recv(65536)
                    if not d:
                        break
                    buf += d
                    while len(buf) >= 6:
                        total = struct.unpack_from('>H', buf, 4)[0] + 7
                        if len(buf) < total:
                            break
                        self.on_tm(buf[:total])
                        buf = buf[total:]
            except OSError as e:
                self.conn_info = 'keine Verbindung zu %s:%d (%s)' % (self.args.pfc, port, e)
            if self.connected:
                self.log('', '', 'Verbindung getrennt', 'bad')
            self.connected, self.sock = False, None
            time.sleep(3)

    def on_tm(self, pkt):
        cfg = self.cfg
        tl = cfg['timeCoarse'] + cfg['timeFine']
        end = len(pkt) - (2 if cfg['crc'] else 0)
        st, sst = pkt[7], pkt[8]
        data = pkt[13 + tl:end]
        crc_ok = not cfg['crc'] or crc16(pkt[:end]) == struct.unpack_from('>H', pkt, end)[0]
        coarse = int.from_bytes(pkt[13:13 + cfg['timeCoarse']], 'big')
        level, text = '', ''
        if st == 1 and len(data) >= 4:
            seq = struct.unpack_from('>H', data, 2)[0] & 0x3FFF
            name = self.sent.get(seq, 'TC #%d' % seq)
            text = '%s: %s' % (REPORT.get(sst, 'Bericht %d' % sst), name)
            if sst % 2 == 0:
                code = struct.unpack_from('>H', data, 4)[0] if len(data) >= 6 else 0
                text += ' — Code %d: %s' % (code, FAIL.get(code, '?'))
                level = 'bad'
            elif sst == 7:
                level = 'ok'
        elif st == 3 and sst == 25:
            sid = int.from_bytes(data[:cfg['sidBytes']], 'big')
            vals = decode_values(cfg['hk'], data, cfg['sidBytes'])
            with self.lock:
                self.hk, self.hk_ts = vals, datetime.now().strftime('%H:%M:%S')
            text = 'Housekeeping SID %d: ' % sid + ', '.join('%s = %s' % kv for kv in vals.items())
            level = 'hk'
        elif st == 5:
            eid = struct.unpack_from('>H', data, 0)[0] if len(data) >= 2 else None
            text = 'Ereignis ID %s, Schwere %d%s' % (eid, sst, (', Daten ' + data[2:].hex()) if len(data) > 2 else '')
            level = 'bad' if sst >= 3 else 'ev'
        elif st == 17 and sst == 2:
            text, level = 'Verbindungstest: Antwort 17,2', 'ok'
        else:
            text = 'TM %d,%d Daten %s' % (st, sst, data.hex())
        try:
            when = (EPOCHS.get(cfg['epoch'], EPOCHS['1958']).timestamp() + coarse)
            text += '  [Bordzeit %s UTC]' % datetime.fromtimestamp(when, timezone.utc).strftime('%H:%M:%S')
        except (OverflowError, OSError, ValueError):
            pass
        if not crc_ok:
            text, level = text + '  CRC FALSCH', 'bad'
        self.log(st, sst, text, level, pkt)

    def send(self, name, st, sst, data, ack):
        cfg, s = self.cfg, self.sock
        if not s:
            raise RuntimeError('keine Verbindung zum EGSE-Baustein')
        with self.lock:
            self.seq = (self.seq + 1) & 0x3FFF
            seq = self.seq
            self.sent[seq] = name
        pkt = encode_tc(cfg['apid'], seq, st, sst, self.args.source_id, data, ack, cfg['crc'])
        s.sendall(pkt)
        self.log(st, sst, 'TC gesendet: %s (%d,%d, Seq %d)' % (name, st, sst, seq), 'tc', pkt)
        return seq

    def send_request(self, req):
        cfg = self.cfg
        ack = int(req.get('ack', 15)) & 0xF
        if req.get('kind') == 'cmd':
            c = next((c for c in cfg['commands'] if c['name'] == req.get('name')), None)
            if not c:
                raise RuntimeError('Kommando unbekannt: %s' % req.get('name'))
            data = b''
            if c['st'] == 8 and c['sst'] == 1:
                data += uint_n(c['fid'] or 0, cfg['fidBytes'])
            data += encode_values(c['params'], req.get('params') or {})
            return self.send(c['name'], c['st'], c['sst'], data, ack)
        if req.get('kind') == 'builtin':
            st, sst = int(req['st']), int(req['sst'])
            if (st, sst) == (17, 1):
                return self.send('Verbindungstest', 17, 1, b'', ack)
            if (st, sst) in ((3, 5), (3, 6), (3, 27)):
                names = {5: 'HK periodisch ein', 6: 'HK periodisch aus', 27: 'HK einmalig'}
                return self.send(names[sst], 3, sst, bytes([1]) + uint_n(cfg['hkSid'], cfg['sidBytes']), ack)
        if req.get('kind') == 'raw':          # freies TC: Service, Subservice, Daten als Hex
            return self.send('frei %s,%s' % (req['st'], req['sst']), int(req['st']), int(req['sst']),
                             bytes.fromhex(str(req.get('hex') or '').replace(' ', '')), ack)
        raise RuntimeError('unbekannte Anfrage')


# ---------------------------------------------------------------- Weboberfläche
PAGE = r"""<!doctype html><html lang="de"><head><meta charset="utf-8"><title>PUS-Konsole</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#f4f5f7;color:#222;font-size:14px}
header{background:#1f3a5f;color:#fff;padding:8px 16px;display:flex;gap:16px;align-items:center}
header b{font-size:16px} .dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px}
main{display:grid;grid-template-columns:420px 1fr;gap:12px;padding:12px}
.card{background:#fff;border:1px solid #d6d9de;border-radius:6px;padding:10px 12px;margin-bottom:10px}
.card h3{margin:0 0 6px;font-size:14px} .sub{color:#667;font-size:12px}
label.p{display:flex;gap:6px;align-items:center;margin:3px 0} label.p span{min-width:110px}
input[type=text],input[type=number]{width:110px;padding:2px 4px}
button{padding:4px 12px;border:1px solid #1f6fb2;background:#1f6fb2;color:#fff;border-radius:4px;cursor:pointer}
button.sec{background:#fff;color:#1f6fb2} button:disabled{opacity:.4}
table{width:100%;border-collapse:collapse;font-size:13px} td,th{padding:3px 6px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}
tr.ok td{color:#1b7f2a} tr.bad td{color:#c62828;font-weight:600} tr.tc td{color:#1f3a5f;background:#eef4fb} tr.hk td{color:#555} tr.ev td{color:#8a5a00}
#log{max-height:calc(100vh - 290px);overflow:auto} .hkv{display:grid;grid-template-columns:auto 1fr;gap:2px 12px}
.err{color:#c62828} .mono{font-family:monospace;font-size:12px}
</style></head><body>
<header><b>PUS-Konsole</b><span id="conn"><span class="dot" style="background:#999"></span>…</span><span id="cfg" class="sub" style="color:#cfe"></span>
<span style="flex:1"></span><label style="color:#fff"><input type="checkbox" id="hkhide"> Housekeeping im Protokoll ausblenden</label></header>
<main><section>
 <div class="card"><h3>Quittungen anfordern</h3>
  <label><input type="checkbox" class="ack" value="8" checked> Annahme</label>
  <label><input type="checkbox" class="ack" value="4" checked> Start</label>
  <label><input type="checkbox" class="ack" value="1" checked> Ende</label>
  <div class="sub">Fehlerberichte kommen immer.</div></div>
 <div id="cmds"></div>
 <div class="card"><h3>Eingebaute Services</h3>
  <button class="sec" onclick="b(17,1)">17,1 Verbindungstest</button>
  <button class="sec" onclick="b(3,27)">3,27 HK jetzt</button>
  <button class="sec" onclick="b(3,5)">3,5 HK ein</button>
  <button class="sec" onclick="b(3,6)">3,6 HK aus</button></div>
 <div class="card"><h3>Freies Telekommando (Test)</h3>
  <label class="p"><span>Service, Sub</span><input type="number" id="rst" value="8" style="width:60px"><input type="number" id="rsst" value="1" style="width:60px"></label>
  <label class="p"><span>Daten (Hex)</span><input type="text" id="rhex" value="0063" style="width:200px"></label>
  <button class="sec" onclick="raw()">Senden</button> <span class="sub">z. B. FID 0x0063 = 99 → Ablehnung Code 7</span></div>
 <div class="card"><button class="sec" onclick="reload()">Konfiguration neu vom PFC laden</button></div>
</section><section>
 <div class="card"><h3>Housekeeping <span id="hkts" class="sub"></span></h3><div id="hk" class="hkv"></div></div>
 <div class="card"><h3>Protokoll</h3><div id="log"><table><tbody id="tb"></tbody></table></div></div>
</section></main>
<script>
let last=0, cfgKey='';
const $=s=>document.querySelector(s);
const ack=()=>[...document.querySelectorAll('.ack')].filter(x=>x.checked).reduce((a,x)=>a|Number(x.value),0);
async function post(body){const r=await fetch('/api/send',{method:'POST',body:JSON.stringify(Object.assign({ack:ack()},body))});const j=await r.json(); if(!j.ok) alert(j.error);}
function b(st,sst){post({kind:'builtin',st,sst})}
function raw(){post({kind:'raw',st:$('#rst').value,sst:$('#rsst').value,hex:$('#rhex').value})}
async function reload(){await fetch('/api/reload',{method:'POST'}); cfgKey=''; poll();}
function send(i){const c=window.CMDS[i]; const p={};
 c.params.forEach(([n,t])=>{const el=document.getElementById('p'+i+'_'+n); p[n]= t==='bool'?el.checked:el.value;});
 post({kind:'cmd',name:c.name,params:p});}
function renderCmds(cfg){window.CMDS=cfg.commands; $('#cmds').innerHTML=cfg.commands.map((c,i)=>
 `<div class="card"><h3>${c.name}</h3><div class="sub">${c.st},${c.sst}${c.fid!==null&&c.st==8&&c.sst==1?' · FID '+c.fid:''}${c.done?' · Ende nach Rückmeldung „'+c.done+'“':''}</div>`+
 c.params.map(([n,t])=>`<label class="p"><span>${n} <span class="sub">${t}</span></span>`+(t==='bool'?`<input type="checkbox" id="p${i}_${n}">`:`<input type="number" step="any" value="0" id="p${i}_${n}">`)+`</label>`).join('')+
 `<button onclick="send(${i})">Senden</button></div>`).join('') || '<div class="card">Keine Kommandos im Baustein definiert.</div>';}
async function poll(){try{const s=await (await fetch('/api/state?after='+last)).json();
 $('#conn').innerHTML=`<span class="dot" style="background:${s.connected?'#4caf50':'#e53935'}"></span>${s.conn}`;
 if(s.cfg){const k=JSON.stringify(s.cfg); if(k!==cfgKey){cfgKey=k; renderCmds(s.cfg);}
  $('#cfg').textContent=`${s.cfg.name}${s.cfg.tab?' (Tab „'+s.cfg.tab+'“)':''} · APID ${s.cfg.apid} · Port ${s.cfg.port} · CRC ${s.cfg.crc?'ein':'aus'}`+(s.cfg.others?' · '+s.cfg.others+' weitere EGSE-Bausteine (--port wählt)':'');}
 if(s.cfgError) $('#cfg').innerHTML='<span class="err">'+s.cfgError+'</span>';
 $('#hk').innerHTML=Object.entries(s.hk).map(([k,v])=>`<b>${k}</b><span class="mono">${v}</span>`).join(''); $('#hkts').textContent=s.hkTs?'Stand '+s.hkTs:'';
 const hide=$('#hkhide').checked, tb=$('#tb');
 s.tm.forEach(e=>{last=e.i; if(hide&&e.level==='hk') return; const tr=document.createElement('tr'); tr.className=e.level;
  tr.innerHTML=`<td class="mono">${e.t}</td><td>${e.st!==''?e.st+','+e.sst:''}</td><td>${e.text}</td>`; tr.title=e.raw; tb.prepend(tr);});
 while(tb.children.length>400) tb.lastChild.remove();
}catch(e){$('#conn').textContent='Konsole nicht erreichbar';} }
setInterval(poll,500); poll();
</script></body></html>"""


def make_handler(k):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def reply(self, code, body, ctype='application/json; charset=utf-8'):
            b = body.encode() if isinstance(body, str) else body
            self.send_response(code)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def do_GET(self):
            if self.path == '/' or self.path.startswith('/index'):
                return self.reply(200, PAGE, 'text/html; charset=utf-8')
            if self.path.startswith('/api/state'):
                after = int(self.path.split('after=')[1]) if 'after=' in self.path else 0
                with k.lock:
                    tm = [e for e in k.tm if e['i'] > after]
                    cfg = dict(k.cfg) if k.cfg else None
                    hk, hk_ts = dict(k.hk), k.hk_ts
                if cfg:
                    cfg.pop('hk', None)
                return self.reply(200, json.dumps({'connected': k.connected, 'conn': k.conn_info, 'cfg': cfg,
                                                   'cfgError': k.cfg_error, 'hk': hk, 'hkTs': hk_ts, 'tm': tm}))
            self.reply(404, '{}')

        def do_POST(self):
            n = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(n) if n else b'{}'
            if self.path == '/api/reload':
                k.load_config()
                return self.reply(200, json.dumps({'ok': not k.cfg_error, 'error': k.cfg_error}))
            if self.path == '/api/send':
                try:
                    seq = k.send_request(json.loads(body or b'{}'))
                    return self.reply(200, json.dumps({'ok': True, 'seq': seq}))
                except Exception as e:     # noqa: BLE001
                    return self.reply(200, json.dumps({'ok': False, 'error': str(e)}))
            self.reply(404, '{}')
    return H


def main():
    ap = argparse.ArgumentParser(description='PUS-Konsole für den Baustein EGSE PUS')
    ap.add_argument('--pfc', required=True, help='IP-Adresse des PFC')
    ap.add_argument('--port', type=int, default=0, help='TCP-Port des EGSE-Bausteins (Standard: aus dem Flow)')
    ap.add_argument('--nodered', type=int, default=1880, help='Port des Node-RED-Editors')
    ap.add_argument('--listen', default='127.0.0.1:8765', help='Adresse:Port der Oberfläche')
    ap.add_argument('--source-id', type=int, default=1, help='Quell-ID der Telekommandos')
    args = ap.parse_args()
    k = Konsole(args)
    host, port = args.listen.rsplit(':', 1)
    srv = ThreadingHTTPServer((host, int(port)), make_handler(k))
    print('PUS-Konsole: http://%s:%s  (PFC %s, Strg+C beendet)' % (host, port, args.pfc))
    if k.cfg_error:
        print(k.cfg_error)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
