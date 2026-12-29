import { createHash } from 'node:crypto';
import { readFile, writeFile, lstat } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const record = new URL('./evidence/iox77-native-20261227.json', import.meta.url);
export const evidenceSHA = '8e4d56b150e17cc86e55f7467e732208211877aacad913ee83a727e0297c3f85';
const sourceSHA = '6d9c8764b7743c4e633e85dab0e82e7ccc3d08d1aec9879e8df859afbc92a01d';
const states = ['before','authorized','extra','restored'];
const labels = ['目标尚未改','只改授权项','夹带了改动','只恢复越权项'];
const safe = s => String(s).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
export function readArchive(bytes) {
  // Pin the *existing* archive, not an arbitrary imported assertion of "native".
  if(createHash('sha256').update(bytes).digest('hex') !== evidenceSHA)
    throw new Error('证据文件不是本次锁定的原始归档，拒绝按该次真机实测展示');
  const r=JSON.parse(bytes.toString('utf8'));
  if(r.upstreamSha256!==sourceSHA || r.baselineUnchanged!==true || r.baseRepeated!==true ||
    r.pcbCandidateSha!==r.pcbBaseSha || r.cases.length!==states.length) throw Error('归档来源或基线不一致');
  const rows=r.cases.map((c,i)=>{
    if(c.name!==states[i] || (i && r.candidateRepeated[c.name]!==true) || typeof c.nativeDrc!=='boolean')
      throw Error('步骤不全或未双遍回读');
    const {R24,R26}=c.refs;
    const tgt=R24==='2K', extra=R26!=='1K', intent=tgt&&!extra?'pass':'block';
    if(c.status!==intent || c.findings.some(f=>f.severity==='block')!==(intent==='block'))
      throw Error('工单复判与归档记录不一致');
    return {...c,tgt,extra,intent,title:labels[i],release:!c.nativeDrc?'BLOCK':'NOT_AUTHORIZED'};
  });
  return {r,rows};
}
export function render({r,rows}) {
  const opening=rows[2].extra && rows[2].refs.R26;
  const details=rows.map((c,i)=>'<details'+(i===2?' open':'')+'><summary><span class="step">0'+(i+1)+'</span> '+c.title+' <strong class="'+c.intent+'">工单 '+c.intent.toUpperCase()+'</strong></summary><div class="inner"><p>原理图读数　R24 = <b>'+safe(c.refs.R24)+'</b>　·　R26 = <b>'+safe(c.refs.R26)+'</b></p><ul>'+c.findings.map(f=>'<li>'+safe(f.message)+'</li>').join('')+'</ul><p>原生 PCB_Drc：<b>'+c.nativeDrc+'</b>。'+(i===3?'只恢复了 R26；不是整板自动回滚。':'')+'</p></div></details>').join('');
  const c=rows[0], count=c.coverage;
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';base-uri \'none\';form-action \'none\'"><title>BoardGuard · IOX-77 原生回读</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f8f5;color:#152620;font:16px/1.65 system-ui,sans-serif}main{max-width:850px;margin:auto;padding:36px 18px}.eyebrow,.step{font:600 13px/1.6 monospace;letter-spacing:.08em;color:#326553}h1{font-size:clamp(26px,6vw,46px);line-height:1.18;margin:12px 0}h2{font-size:21px;margin:22px 0 7px}.summary{border-left:4px solid #a33;padding:12px 16px;background:#fceee9}.meta{color:#42594d}.step{margin-right:8px}details{background:white;border:1px solid #cedbd4;border-radius:9px;margin:9px 0}summary{padding:12px 15px;cursor:pointer}summary:focus-visible{outline:3px solid #2b6682}strong{float:right;font-size:14px}.block{color:#a03824}.pass{color:#14654d}.inner{padding:0 15px}code{overflow-wrap:anywhere;font-size:12px}a{color:#135a75}</style><main><header><div class="eyebrow">BOARDGUARD　/　四层开发板　/　历史原生回读</div><h1>工单只准改 R24。<br>多改一个，能找出来吗？</h1><p>IOX-77 是上游的四层 GPIO 开发板，不是 AI 生成的板。以下是 2026-12-27 嘉立创 EDA 专业版 4.1.128 和 BoardGuard V4 的归档回读；本页只核验并重放，不启动 EDA。</p></header><p class="summary"><b>整板不放行。</b> 越权步骤 R26 从 1K 变为 '+safe(opening)+'；恢复后工单通过，但四次原生 DRC 都返回 false。</p><p class="meta">'+safe(count.parts)+' 器件 · '+safe(count.pins)+' 引脚 · '+safe(c.lineCount)+' 走线 · '+safe(c.viaCount)+' 过孔</p><h2>四步操作记录</h2><p>点开一行查看哪一个器件、哪项值触发了判定。</p>'+details+'<h2>证据能说明什么</h2><p>前后 PCB 文件摘要相同，原理图值有变化。原始导入项目未被改写。本页只定位到器件位号，不虚构画布坐标；归档没有逐条 DRC 项目，不能从布尔值推断错误数或位置。</p><p>历史记录只报告意图门与原生 DRC，不是制造许可、布线修复或 5.0 原生适配通过。当前 lab.2 仍会拒绝缺少受信 profile 的旧导入工程。</p><p>锁定证据 SHA-256：<code>'+evidenceSHA+'</code><br>公开工程：<a href="'+safe(r.upstream)+'" target="_blank" rel="noopener noreferrer">上游 IOX-77 固定版本</a></p><footer>#嘉立创EDA AI生态热身赛</footer></main></html>';
}
export async function cli(argv){
  const opts=new Map(),flags=new Set();for(let i=0;i<argv.length;i++){const k=argv[i];if(k==='--require-board-pass'&&!flags.has(k))flags.add(k);else if(['--source','--html'].includes(k)&&!opts.has(k)&&argv[i+1]&&!argv[i+1].startsWith('--'))opts.set(k,argv[++i]);else throw Error('用法：node experimental/v5/iox77-replay.mjs [--source FILE] [--html NEW.html] [--require-board-pass]');}
  const source=opts.get('--source')||fileURLToPath(record),stat=await lstat(source);
  if(!stat.isFile()||stat.size!==3894) throw Error('不是已知大小的普通证据文件');
  const result=readArchive(await readFile(source));
  if(opts.has('--html')) await writeFile(opts.get('--html'),render(result),{flag:'wx'});
  for(const row of result.rows) console.log(row.name+'  R24='+row.refs.R24+'  R26='+row.refs.R26+'  intent='+row.intent.toUpperCase()+'  nativeDRC='+row.nativeDrc);
  console.log('ARCHIVE=VERIFIED  SOURCE=HISTORICAL_NATIVE  FRESH_NATIVE_RUN=NO  BOARD_RELEASE=BLOCK');
  return flags.has('--require-board-pass')?1:0;
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) cli(process.argv.slice(2)).then(c=>process.exitCode=c).catch(e=>{console.error(e.message);process.exitCode=2;});
