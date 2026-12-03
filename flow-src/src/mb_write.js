// Digitalausgänge als Coils ab Adresse 0 (FC15), Analogausgänge als Register ab Adresse 0 (FC16)
const v = msg.payload;
if (!Array.isArray(v) || v.length === 0) return null;
if (msg.topic === 'ao') return { payload: { value: v, fc: 16, unitid: 1, address: 0, quantity: v.length } };
return { payload: { value: v, fc: 15, unitid: 1, address: 0, quantity: v.length } };
