// Deliberately standalone: no dependency on the engine, examples or CLI output.
// Each component row is [reference, value, net at pin 1, net at pin 2, ...].
// "move" changes endpoints, not the protected net name. Oracle peers are written
// independently in truth.mjs, not calculated by traversing the fixture's nets.
import { createHash } from 'node:crypto';

export const encode = data => JSON.stringify(data, null, 2) + '\n';
export const sha = text => createHash('sha256').update(text).digest('hex');

const designs = {
  D1: {
    page: 'Main', main: ['R1','2kΩ'], other: ['R2','4.7kΩ'], protect: 'R1.2',
    parts: [
      ['R1','1kΩ','VCC','OUT'], ['R2','10kΩ','AUX','GND'],
      ['R3','470Ω','OUT','GND'], ['J1','header','VCC','AUX','GND'],
    ],
  },
  D2: {
    page: 'Sense', main: ['R5','100Ω'], protect: 'R6.1',
    parts: [
      ['J2','header','IN','SENSE','EXT','GND'], ['R5','82Ω','IN','SENSE'],
      ['R6','220Ω','SENSE','GND'], ['R7','1MΩ','EXT','GND'],
    ],
    move: {'J2.2':'EXT','J2.3':'SENSE'},
  },
  H1: {
    page: 'Feedback', main: ['R17','680Ω','0.68 kΩ'], other: ['R18','8.2kΩ','6800Ω'],
    protect: 'R17.2', move: {'R19.1':'REF','R20.1':'FB'},
    parts: [
      ['R17','470Ω','VIN','FB'], ['R18','6.8kΩ','REF','GND'],
      ['R19','2kΩ','FB','GND'], ['R20','3kΩ','REF','VIN'],
      ['J1','header','VIN','FB','REF','GND'],
    ],
  },
  H2: {
    page: '采样端', main: ['R203','1.5kΩ','1500 ohms'], other: ['R208',null,'47 KΩ'],
    protect: 'J9.3', move: {'R205.1':'BUS','R207.1':'VMID'},
    parts: [
      ['J9','header','VDD','BUS','VMID','GND'], ['R208','47000Ω','BUS','GND'],
      ['R203','1kΩ','VDD','VMID'], ['R205','1.2kΩ','VMID','GND'],
      ['R207','1.8kΩ','BUS','GND'], ['R210','100kΩ','VDD','BUS'],
    ],
  },
  H3: {
    page: 'Bridge', main: ['R41','2.2MΩ','2200kΩ'], other: ['R44','1.2MΩ','1000kΩ'],
    protect: 'R43.1', move: {'J4.2':'NEG','J4.3':'POS'},
    parts: [
      ['R41','1MΩ','HIGH','POS'], ['R42','1MΩ','HIGH','NEG'],
      ['R43','1MΩ','POS','LOW'], ['R44','1MΩ','NEG','LOW'],
      ['J4','header','HIGH','POS','NEG','LOW'],
    ],
  },
  H4: {
    page: 'Tap-3', main: ['R1001','330mΩ','0.330 Ω'], other: ['R1004',null,'0.1Ω'],
    protect: 'R1002.2', move: {'J7.3':'C','J7.4':'B'},
    parts: [
      ['R1004','100mΩ','C','ZERO'], ['R1001','220mΩ','TOP','A'],
      ['J7','header','TOP','A','B','C','ZERO'], ['R1002','100mΩ','A','B'],
      ['R1003','100mΩ','B','C'],
    ],
  },
};

const anchor = point => {
  const [ref,pin] = point.split('.');
  return {ref,pin};
};
const projection = doc => {
  const common = {schemaVersion:1, source:'fixture', sha256:sha(encode(doc))};
  const parts = doc.parts ?? [];
  const components = parts.map(([ref,value]) => ({
    ref, value, kind:ref.startsWith('R') ? 'resistor' : 'connector',
  }));
  return {
    values: {...common,expectedPages:[doc.page],pages:doc.parts ? [{id:doc.page,components}] : []},
    pins: {...common,page:doc.page,complete:!!doc.parts,
      components:parts.map(([ref,,...nets]) => ({
        ref,pins:nets.map((net,index) => ({number:String(index+1),net})),
      }))},
  };
};

export function inputs(design, mutation, rule='P') {
  const d = designs[design];
  const base = {page:d.page, parts:d.parts};
  const next = structuredClone(base);
  const part = ref => next.parts.find(row => row[0] === ref);
  if (mutation !== 'unchanged') part(d.main[0])[1] = d.main[1];
  switch (mutation) {
    case 'correct': case 'unchanged': case 'malformed': break;
    case 'equivalent':
      part(d.main[0])[1] = d.main[2];
      part(d.other[0])[1] = d.other[2];
      next.parts.reverse();
      break;
    case 'extra': part(d.other[0])[1] = d.other[1]; break;
    case 'wrong': part(d.other[0])[1] = '3.3kΩ'; break;
    case 'delete': next.parts = next.parts.filter(row => row[0] !== d.other[0]); break;
    case 'rewire':
      for (const [point,net] of Object.entries(d.move)) {
        const {ref,pin} = anchor(point);
        part(ref)[Number(pin)+1] = net;
      }
      break;
    case 'rename':
      for (const row of next.parts) for (let i=2; i<row.length; i++) {
        if (row[i] === 'SENSE') row[i] = 'SENSE_NEXT';
      }
      break;
    case 'missing': next.parts = null; break;
    case 'ambiguous': next.parts.push([...part(d.other[0])]); break;
    default: throw Error('Unhandled case ' + mutation);
  }

  const a = projection(base), b = projection(next);
  const common = {schemaVersion:1,baseSha256:a.values.sha256,confirmed:true};
  const required = (rule === 'Q' ? [d.main,d.other] : [d.main]).map(([ref,to]) => ({
    page:d.page,ref,field:'value',from:d.parts.find(row => row[0] === ref)[1],to,
  }));
  const valuePolicy = {...common,required,allow:[]};
  const pinPolicy = {...common,protected:[anchor(d.protect)]};
  const files = {
    'source-a':base, 'source-b':next,
    'base':a.values, 'candidate':b.values, 'policy':valuePolicy,
    'base-pins':a.pins, 'candidate-pins':b.pins, 'policy-pins':pinPolicy,
  };
  const contents = Object.fromEntries(Object.entries(files).map(([k,v]) => [k+'.json',encode(v)]));
  // Separate bad-export control: intentionally truncated JSON, not an EDA failure.
  if (mutation === 'malformed') contents['candidate.json'] = '{"schemaVersion":';
  return contents;
}
