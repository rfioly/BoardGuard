'use strict';
const dataset=JSON.parse(document.querySelector('#dataset').textContent), q=id=>document.getElementById(id);
const names={'baseline':'基准','authorized':'授权候选','unapproved-capacitor':'额外改值'}, labels={intent:'原理图授权',pcb:'PCB 源证据',drc:'原生 DRC',function:'功能回归',provenance:'来源与映射'}, stateName={pass:'通过',review:'待复核',block:'拦截'}, color={pass:'green',review:'amber',block:'red'};
let boardIndex=0, caseIndex=1, stageIndex=2, imageUrl=null, view='B';
function node(tag,txt='',cls=''){const n=document.createElement(tag);n.className=cls;n.textContent=txt;return n;}
function append(parent,...children){parent.append(...children);return parent;}
function replace(id,...children){q(id).replaceChildren(...children);}
const current=()=>dataset.cases[caseIndex], board=()=>dataset.boards[boardIndex], metrics=(cap,value)=>append(node('div','','card'),node('div',cap,'cap'),node('div',value,'big'));
function render(){
 const c=current(), b=board(), gates=c.result.gates;
 const hold=c.result.status==='block'?'BLOCK · 拒绝候选':'HOLD · 暂缓接纳';
 q('decisionPill').textContent=hold;q('decisionPill').className='tag '+color[c.result.status];
 q('gateStatus').textContent=stateName[c.result.status];q('gateStatus').className='badge '+color[c.result.status];
 const stages=[['01 基线','✓ 版本锁定','基线与候选均保留原始摘要。当前是独立 RC 数据。'],['02 授权',stateName[gates[0].status],gates[0].detail],['03 功能仿真',stateName[gates[3].status],gates[3].detail],['04 版图对照','△ 参考板解析','仅官方样例原始记录；当前 RC 没有同板 PCB 证据。'],['05 原生 DRC','○ 未验证','原生 EDA 未连接时不可把检查结果标为通过。'],['06 接纳 / 拒绝',hold,'原始项目保持不变。真实 PCB 和原理图身份映射未完成。']];
 replace('stepbar',...stages.map((s,i)=>{const el=append(node('button','', 'step'+(i===stageIndex?' active':'')),node('b',s[0]),node('i',s[1]));el.type='button';el.setAttribute('aria-pressed',i===stageIndex);el.onclick=()=>{stageIndex=i;render();q('stepbar').children[i].focus()};return el;}));
 q('stageDetail').textContent=stages[stageIndex][2];
 replace('stats',metrics('原始 COMPONENT 记录',b.recordCounts.COMPONENT??0),metrics('原始 LINE 记录',b.recordCounts.LINE??0),metrics('基线 + V5 回归',dataset.tests),metrics('原生 PCB / DRC','待验证'));
 replace('cases',...dataset.cases.map((item,i)=>{const el=append(node('button','','card case-choice'),node('div',names[item.case],'cap'),node('span',item.simulation.cutoffHz.toFixed(2)+' Hz','big '+color[item.result.status]),node('span',stateName[item.result.status],'small'));el.type='button';el.setAttribute('aria-pressed',i===caseIndex);el.onclick=()=>{caseIndex=i;render();q('cases').children[i].focus()};return el;}));
 replace('caseDetail',node('span','R '+(c.projection.ohms/1000)+' kΩ · C '+(c.projection.farads*1e6)+' μF'),node('b',c.simulation.samples+' 点 · 目标 '+c.projection.minHz+'–'+c.projection.maxHz+' Hz'));
 replace('boardMetrics',metrics('原理图页',b.schematicPages),metrics('COMPONENT',b.recordCounts.COMPONENT??0),metrics('VIA',b.recordCounts.VIA??0));
 q('boardSource').textContent=b.fileName+' / '+b.title+' · '+b.records.toLocaleString('en-US')+' 原始记录';
 replace('gateList',...gates.map(g=>append(node('div','','gate'),node('b',labels[g.id]||g.id),node('b',stateName[g.status]||'未知',color[g.status]||'amber'),node('p',g.detail))));
 replace('findings',...c.result.intent.findings.map(f=>node('div',f.message,'finding')));
 replace('decision',node('strong',hold,color[c.result.status]),node('div','当前结论来自真实实验记录；原生 DRC 和同板映射缺失，不能认证整板。','muted'));
 q('modelHash').textContent=c.simulation.modelSha256;q('boardHash').textContent=b.sourceContainerSha256;
 q('raw').textContent=JSON.stringify({rcExperiment:c,independentReferenceBoard:b},null,2);
}
function setView(v){view=v==='A'?'A':'B';q('shell').className=view==='A'?'layout':'';q('nav').classList.toggle('hidden',view!=='A');q('stepbar').classList.toggle('hidden',view==='A');q('stageDetail').classList.toggle('hidden',view==='A');q('stats').classList.toggle('hidden',view!=='A');q('panels').className=view==='A'?'row':'split';q('headline').textContent=view==='A'?'硬件改版验收工作台':'改版验证实验室';q('viewA').setAttribute('aria-pressed',view==='A');q('viewB').setAttribute('aria-pressed',view==='B');try{localStorage.setItem('boardguard-v5-view',view)}catch{}}
q('viewA').onclick=()=>setView('A');q('viewB').onclick=()=>setView('B');
document.querySelectorAll('[data-jump]').forEach(el=>el.onclick=()=>{document.querySelectorAll('[data-jump]').forEach(x=>x.classList.toggle('active',x===el));q(el.dataset.jump).scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});
dataset.boards.forEach((b,i)=>{let option=node('option',b.fileName+' / '+b.title);option.value=i;q('boardSelect').append(option)});
function resetImage(){if(imageUrl)URL.revokeObjectURL(imageUrl);imageUrl=null;q('boardImage').value='';q('boardScreen').className='screen placeholder';replace('boardScreen',append(node('div'),node('b','添加本地 EasyEDA Viewer 导出图'),node('div','仅显示用户选中的 PNG/JPEG，不代表已验证版图。','small')));q('imageStatus').textContent='未加载图片';}
q('boardSelect').onchange=()=>{boardIndex=Number(q('boardSelect').value);resetImage();render()};
q('boardImage').onchange=()=>{const file=q('boardImage').files[0];if(!file)return;if(!['image/png','image/jpeg'].includes(file.type)||file.size>20*1024*1024){resetImage();q('imageStatus').textContent='仅支持 20 MiB 内 PNG/JPEG';return}if(imageUrl)URL.revokeObjectURL(imageUrl);imageUrl=URL.createObjectURL(file);const img=node('img');img.alt='用户本地选择的参考图片，身份未认证';img.onload=()=>{q('imageStatus').textContent='本地图片 · 未校验与参考 PCB 的对应关系'};img.onerror=()=>{resetImage();q('imageStatus').textContent='无法解码图片'};img.src=imageUrl;q('boardScreen').className='screen';replace('boardScreen',img)};
q('clearBoardImage').onclick=resetImage;
q('export').onclick=()=>{const data={scope:'offline evidence viewer; distinct RC and PCB experiments; not native EDA verification',rcExperiment:current(),independentReferenceBoard:board()};const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}));const a=node('a');a.href=url;a.download='boardguard-'+current().case+'-evidence.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);q('toast').textContent='已生成当前候选的证据文件（仅本地）'};
resetImage();render();try{setView(localStorage.getItem('boardguard-v5-view')||'B')}catch{setView('B')}
