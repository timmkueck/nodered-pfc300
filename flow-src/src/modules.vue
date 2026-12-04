<template>
  <div class="mod" v-if="p">
    <div :class="['sum', p.summary.level]">{{ p.summary.text }}</div>

    <div v-if="p.diag && p.diag.length" class="sum bad">
      Moduldiagnose: <div v-for="d in p.diag" :key="d">{{ d }}</div>
    </div>

    <div :class="['io', p.io.ok ? 'okc' : 'badc']">
      I/O {{ p.io.ok ? 'OK' : 'GESTÖRT → alle Ausgänge aus' }}
      <span v-if="!p.io.aiOk"> · Analogwerte ungültig</span>
      <span v-if="p.io.error"> · {{ p.io.error }}</span>
    </div>
    <div class="gw">
      Gateway <b :class="p.gw.status === 'online' ? 'okc' : 'badc'">{{ p.gw.status }}</b>
      · Zyklus {{ p.gw.cycleTime }} ms (Dauer {{ us(p.gw.cycleDuration) }}, max. {{ us(p.gw.maxCycleDuration) }})
      · Fehler {{ p.gw.errors }} · Overruns {{ p.gw.overruns }}
      · Kanäle: {{ p.hw.DI }} DI, {{ p.hw.DO }} DO, {{ p.hw.AI }} AI, {{ p.hw.AO }} AO
      <span class="t">· {{ p.time }}</span>
    </div>

    <div class="bar">
      <button class="primary" @click="send({ topic: 'setRef' })">Aktuellen Stand als Referenz übernehmen</button>
      <button @click="clearRef">Referenz löschen</button>
      <span v-if="p.ref" class="t">Referenz: {{ p.ref.count }} Module, gespeichert {{ new Date(p.ref.saved).toLocaleString('de-DE') }}</span>
      <span v-else class="t">keine Referenz gespeichert</span>
    </div>

    <table>
      <thead>
        <tr><th>Pos.</th><th>erkannt (Gateway)</th><th>Typcode</th><th>Bestellnr. / Notiz</th><th>Kanäle</th><th>aktuelle Werte</th><th>Abgleich</th></tr>
      </thead>
      <tbody>
        <tr v-for="r in p.rows" :key="r.position" :class="rowClass(r.check)">
          <td>{{ r.position }}</td>
          <td>{{ r.name }}<div class="sub">{{ r.kind }}<span v-if="r.order"> · vermutl. {{ r.order }}</span></div></td>
          <td class="sub">{{ r.typeCode }}</td>
          <td><input type="text" :value="draft[r.position] !== undefined ? draft[r.position] : r.note"
                     placeholder="z. B. 750-414" @focus="editing = r.position"
                     @input="draft[r.position] = $event.target.value" @blur="saveNote(r.position)"
                     @keyup.enter="$event.target.blur()"></td>
          <td>{{ r.channels }}</td>
          <td class="vals">
            <span v-for="c in r.di" :key="'i' + c.n" :class="['bit', { on: c.v }]" :title="'DI ' + c.n">{{ c.n }}</span>
            <span v-for="c in r.do" :key="'o' + c.n" :class="['bit', 'out', { on: c.v }]" :title="'DO ' + c.n">{{ c.n }}</span>
            <div v-for="c in r.ai" :key="'a' + c.n">AI {{ c.n }}: {{ c.txt }}</div>
            <div v-for="c in r.ao" :key="'q' + c.n">AO {{ c.n }}: {{ c.txt }}</div>
            <div v-if="r.diag" :class="['diag', r.diag.level]">{{ r.diag.text }}</div>
            <div v-if="r.cfg" class="cfg">
              <div class="cfgh">Signalart je Kanal (im Modul eingestellt)
                <button class="sm" @click="send({ topic: 'cfgRead' })">neu lesen</button></div>
              <div v-for="c in r.cfg" :key="'c' + c.n" class="cfgrow">
                <span class="cfgn">AI {{ c.n }}</span>
                <select :value="selVal(r.position, c)" :disabled="c.busy || c.type === null"
                        @change="sel[r.position + '/' + c.table] = Number($event.target.value)">
                  <option v-for="o in r.cfgOptions" :key="o.v" :value="o.v">{{ o.t }}</option>
                </select>
                <button class="sm primary" :disabled="c.busy || c.type === null || selVal(r.position, c) === c.type"
                        @click="apply(r, c)">übernehmen</button>
                <span v-if="c.busy" class="t">wird geschrieben …</span>
                <span v-else-if="c.msg" :class="c.msg.level === 'ok' ? 'okc' : 'badc'">{{ c.msg.txt }}</span>
                <span v-else-if="c.type === null" class="t">wird gelesen …</span>
              </div>
            </div>
          </td>
          <td><b>{{ checkText(r.check) }}</b><div v-if="r.refText" class="sub">Referenz: {{ r.refText }}</div></td>
        </tr>
        <tr v-for="m in p.missing" :key="'m' + m.position" class="bad">
          <td>{{ m.position }}</td><td>— fehlt —<div class="sub">Referenz: {{ m.name }}</div></td><td></td>
          <td>{{ m.note }}</td><td>{{ m.channels }}</td><td></td><td><b>fehlt</b></td>
        </tr>
      </tbody>
    </table>

    <p class="hint">
      Reihenfolge = KBUS-Position von links (Pos. 1 = direkt neben dem PFC). Kanäle zählen je Klasse (DI/DO/AI/AO) von links nach rechts ab 1.
      Passive Module (Einspeisung 750-602/-612/-613, Busverlängerung 750-627/-628, Endmodul 750-600) haben keine Prozessdaten
      und erscheinen nicht oder ohne Kanäle. Digitale Module meldet der KBUS nur mit Kanalzahl, nicht mit Bestellnummer:
      die Bestellnummer in der Notizspalte eintragen, sie wird gespeichert.
      DO/AO-Werte sind die Rückmeldung des Gateways (was am Modul ausgegeben wird).
      Diagnose der Analogmodule aus dem Statusregister jedes Kanals: Eingänge meldet das Gateway selbst (z. B. Drahtbruch / Fühler fehlt,
      Messbereich über-/unterschritten), Ausgänge werden reihum etwa alle 3 s gelesen (z. B. fehlende 24-V-Feldversorgung beim 750-597
      = rote LED 9, Drahtbruch beim 750-564). Digitale Module haben keine Register.
      Beim 750-471 lässt sich die Signalart je Kanal hier umstellen (Gateway 3.5.1-reg1 mit REG_WRITE=1, ANLEITUNG 8.5.1):
      das Gateway ändert nur diese Einstellung im Modul und prüft sie durch Zurücklesen. Danach im Baustein „Eingang AI“
      dieselbe Signalart wählen.
    </p>
  </div>
  <div v-else>warte auf Daten …</div>
</template>

<script>
export default {
  data() { return { draft: {}, editing: null, sel: {} } },
  computed: { p() { return this.msg && this.msg.payload && this.msg.payload.rows ? this.msg.payload : null } },
  methods: {
    us(v) { return typeof v === 'number' ? (v / 1000).toFixed(2) + ' ms' : '–' },
    checkText(c) { return { ok: '✔ passt', neu: 'neu', 'geändert': 'geändert', 'keine Referenz': '–' }[c] || c },
    rowClass(c) { return c === 'ok' ? 'ok' : (c === 'neu' || c === 'geändert') ? 'bad' : '' },
    saveNote(pos) {
      if (this.draft[pos] !== undefined) this.send({ topic: 'note', payload: { position: pos, text: this.draft[pos] } })
      this.editing = null
      setTimeout(() => { delete this.draft[pos] }, 1500)
    },
    selVal(pos, c) { const k = pos + '/' + c.table; return this.sel[k] !== undefined ? this.sel[k] : c.type },
    apply(r, c) {
      const k = r.position + '/' + c.table
      const v = this.selVal(r.position, c)
      const o = r.cfgOptions.find(x => x.v === v)
      if (!o) return
      if (!confirm('Pos. ' + r.position + ' ' + (r.order || r.name) + ', AI ' + c.n + ':\nSignalart von „' + c.typeText +
                   '“ auf „' + o.t + '“ umstellen?\n\nDie Einstellung wird im Modul geändert. Danach im Baustein „Eingang AI“ ' +
                   'dieselbe Signalart wählen.')) return
      this.send({ topic: 'cfgSet', payload: { position: r.position, table: c.table, value: v } })
      delete this.sel[k]
    },
    clearRef() { if (confirm('Referenz wirklich löschen?')) this.send({ topic: 'clearRef' }) }
  }
}
</script>

<style scoped>
.mod { font-size: 14px; overflow-x: auto; }
.sum { padding: 8px 12px; border-radius: 4px; font-weight: 600; margin-bottom: 8px; }
.sum.ok { background: #e3f4e5; color: #1b7f2a; } .sum.bad { background: #fde3e3; color: #c62828; } .sum.grey { background: #eee; color: #444; }
.io { font-weight: 600; margin-bottom: 4px; }
.gw { margin-bottom: 8px; color: #333; } .okc { color: #1b7f2a; } .badc { color: #c62828; }
.bar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.bar button { padding: 6px 12px; border: 1px solid #888; border-radius: 4px; background: #f4f4f4; cursor: pointer; }
.bar button.primary { background: #0094ce; color: #fff; border-color: #0094ce; }
.t { color: #666; }
table { border-collapse: collapse; width: 100%; }
th, td { border-bottom: 1px solid #ddd; padding: 4px 6px; text-align: left; vertical-align: top; }
tr.ok td:last-child { color: #1b7f2a; } tr.bad { background: #fde3e3; }
.sub { color: #777; font-size: 12px; }
input[type=text] { width: 120px; }
.vals { max-width: 360px; }
.bit { display: inline-block; min-width: 22px; text-align: center; border: 1px solid #aaa; border-radius: 3px; font-size: 11px; background: #eee; margin: 1px; }
.bit.out { border-style: dashed; }
.bit.on { background: #43a047; color: #fff; border-color: #2e7d32; }
.diag { font-size: 12px; margin-top: 2px; } .diag.ok { color: #1b7f2a; } .diag.bad { color: #c62828; font-weight: 600; } .diag.grey { color: #777; }
.cfg { margin-top: 6px; padding-top: 4px; border-top: 1px dashed #ccc; font-size: 12px; }
.cfgh { color: #555; margin-bottom: 2px; }
.cfgrow { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 2px 0; }
.cfgn { min-width: 40px; }
.cfg select { font-size: 12px; padding: 1px 4px; border: 1px solid #888; border-radius: 3px; background: #fff; min-width: 130px; appearance: auto; }
button.sm { padding: 1px 8px; font-size: 12px; border: 1px solid #888; border-radius: 3px; background: #f4f4f4; cursor: pointer; }
button.sm.primary { background: #0094ce; color: #fff; border-color: #0094ce; }
button.sm:disabled { opacity: .4; cursor: default; }
.hint { color: #666; font-size: 12px; margin-top: 10px; }
</style>
