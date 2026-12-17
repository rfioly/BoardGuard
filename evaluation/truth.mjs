// Manual oracle, written without importing any generator or BoardGuard code.
// Each held design has its own complete list/order; numbers don't encode verdicts.
// Resistance tuple: reference, original, goal (or illicit), equivalent spelling.
// Peers at the protected pin are given as: unchanged; removed; added.
const oracle = {
  D1: ['Main', ['R1','1kΩ','2kΩ'], ['R2','10kΩ','4.7kΩ'],
       ['R1.2','OUT',['R3.1'],[],[]]],
  D2: ['Sense', ['R5','82Ω','100Ω'], null,
       ['R6.1','SENSE',['R5.2'],['J2.2'],['J2.3']]],
  H1: ['Feedback', ['R17','470Ω','680Ω','0.68 kΩ'], ['R18','6.8kΩ','8.2kΩ','6800Ω'],
       ['R17.2','FB',['J1.2'],['R19.1'],['R20.1']]],
  H2: ['采样端', ['R203','1kΩ','1.5kΩ','1500 ohms'], ['R208','47000Ω',null,'47 KΩ'],
       ['J9.3','VMID',['R203.2'],['R205.1'],['R207.1']]],
  H3: ['Bridge', ['R41','1MΩ','2.2MΩ','2200kΩ'], ['R44','1MΩ','1.2MΩ','1000kΩ'],
       ['R43.1','POS',['R41.2'],['J4.2'],['J4.3']]],
  H4: ['Tap-3', ['R1001','220mΩ','330mΩ','0.330 Ω'], ['R1004','100mΩ',null,'0.1Ω'],
       ['R1002.2','B',['R1003.1'],['J7.3'],['J7.4']]],
};

const held = [
  ['H1',['extra','missing','correct','rewire','equivalent','unchanged']],
  ['H2',['rewire','equivalent','unchanged','correct','delete','ambiguous']],
  ['H3',['equivalent','correct','ambiguous','extra','unchanged','rewire']],
  ['H4',['unchanged','delete','rewire','missing','correct','equivalent']],
];
const controls = [
  ['T1-P','D1','extra'], ['T1-Q','D1','extra','Q'],
  ['T2','D1','unchanged'], ['T3','D1','correct'],
  ['T4','D1','missing'], ['Q-unchanged-R2','D1','correct','Q'],
  ['Q-wrong-R2','D1','wrong','Q'], ['net-rename','D2','rename'],
  ['net-change','D2','rewire'], ['bad-export','D1','malformed'],
];

function expected(design,mutation,rule) {
  if (mutation === 'malformed') return {status:'error',value:'error',pin:'skip'};
  const [page,main,other,[anchor,net,same,removed,added]] = oracle[design];
  const gap = ['missing','ambiguous'].includes(mutation);
  const rewire = mutation === 'rewire';
  const value = gap ? 'review' :
    ['delete','wrong','unchanged'].includes(mutation) ||
    (mutation === 'extra' && rule === 'P') ||
    (mutation === 'correct' && rule === 'Q') ? 'block' : 'pass';
  const pin = gap ? 'review' : rewire ? 'block' : 'pass';
  const status = rewire ? 'block' : value;
  const findings = [];
  const target = ([ref,before,goal],after,met) => ({
    type:met?'target-met':'target-missed',severity:met?'info':'block',
    page,ref,field:'value',before,after,expected:goal,
  });

  if (mutation === 'missing') findings.push({type:'missing-page',page,severity:'review'});
  else {
    const [,,goal,equivalent] = main;
    const actual = mutation === 'unchanged' ? main[1] : mutation === 'equivalent' ? equivalent : goal;
    findings.push(target(main,actual,mutation !== 'unchanged'));
    if (rule === 'Q') {
      const r2 = {correct:'10kΩ',wrong:'3.3kΩ',extra:'4.7kΩ'}[mutation];
      findings.push(target(other,r2,mutation === 'extra'));
    } else if (other) {
      const [ref,before,illicit,alternate] = other;
      switch (mutation) {
        case 'extra': findings.push({type:'unauthorized',severity:'block',page,ref,field:'value',before,after:illicit}); break;
        case 'delete': findings.push({type:'removed',severity:'block',page,ref,field:'presence',before:'resistor · '+before}); break;
        case 'equivalent': findings.push({type:'equivalent',severity:'info',page,ref,field:'value',before,after:alternate}); break;
        case 'ambiguous': findings.push({type:'uncertain-identity',severity:'review',page,ref}); break;
      }
    }
  }

  const peers = [...same,...removed].sort();
  const pins = gap ? {code:mutation === 'missing'?'incomplete-snapshot':'duplicate-ref'} : {
    anchor,before:{net,peers},
    after:{net:mutation === 'rename'?'SENSE_NEXT':net,peers:rewire?[...same,...added].sort():peers},
    removed:rewire?removed:[],added:rewire?added:[],
  };
  return {status,value,pin,page,findings,pins};
}

export const cases = [
  ...controls,
  ...held.flatMap(([design,order]) => order.map((op,i) => [design+'-'+(i+1),design,op])),
].map(([id,design,mutation,rule='P']) => ({
  id,design,split:design.startsWith('H')?'held':'dev',mutation,rule,expected:expected(design,mutation,rule),
}));
