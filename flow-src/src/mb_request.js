// Leseanfragen an den lokalen Modbus-Server (Zuordnung wie Feldbuskoppler 750-352/-362):
//   FC2 Discrete Inputs ab 0 = Digitaleingänge, FC4 Input Register ab 0 = Analogeingänge
const hw = global.get('hw');
if (!hw) return null;
const di = hw.DI > 0 ? { topic: 'di', payload: { fc: 2, unitid: 1, address: 0, quantity: hw.DI } } : null;
const ai = hw.AI > 0 ? { topic: 'ai', payload: { fc: 4, unitid: 1, address: 0, quantity: hw.AI } } : null;
return [[di, ai].filter(Boolean)];
