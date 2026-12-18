"""Test the built panel's project-switch guard in a simulated editor, not a native host."""
import json, subprocess, tempfile, zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
extension = root / "extension"
manifest = json.loads((extension / "extension.json").read_text(encoding="utf-8-sig"))
with zipfile.ZipFile(extension / f"boardguard_v{manifest['version']}.eext") as archive:
    assert archive.testzip() is None
    html = archive.read("iframe/index.html").decode()
fixture = root / "evidence/v4-1217/linked-vs-rewired"
nonempty_fixture = root / "evidence/v4-1217/multi-vs-swap"
inputs = {
    "nonemptyBase": json.loads((nonempty_fixture / "base.json").read_text(encoding="utf-8-sig")),
    "nonemptyPolicy": json.loads((nonempty_fixture / "policy.json").read_text(encoding="utf-8-sig")),
    "js": html.split("<script>", 1)[1].split("</script>", 1)[0],
    "base": json.loads((fixture / "base.json").read_text(encoding="utf-8-sig")),
    "policy": json.loads((fixture / "policy.json").read_text(encoding="utf-8-sig")),
}

runner = r"""
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
const {js,base,policy,nonemptyBase,nonemptyPolicy} = JSON.parse(readFileSync(process.argv[2]));
const old = base.project;
const other = 'new-project';
class Element {
  value=''; checked=false; children=[]; textContent=''; className=''; disabled=false; hidden=false;
  replaceChildren(...items){this.children=items;this.value='';this.textContent=''}
  add(o){this.children.push(o)}
  append(...items){this.children.push(...items)}
}
const els = new Map();
const get = id => (els.has(id) || els.set(id,new Element()),els.get(id));
const document = {getElementById:get,createElement:()=>new Element(),querySelectorAll:()=>els.values()};
class Option {constructor(t,v){this.textContent=t;this.value=v;}}
let active = old, writes = [], reads = [], switchAfterRead = false, failRead = false, failFocus = false;
const savedFor = project => JSON.stringify({base:{...base,project},policy});
const eda = {
  dmt_SelectControl:{getCurrentDocumentInfo:async()=>{
    if(failFocus) throw new Error('host context unavailable');
    return {documentType:1,parentProjectUuid:active,uuid:'page',tabId:'tab'};
  }},
  sys_Storage:{
    getExtensionUserConfig: async key=>{
      reads.push(key);
      if(switchAfterRead) active=old;
      if(failRead) throw new Error('host storage unavailable');
      if(key==='boardguard-v4-conflicting') return savedFor('conflicting').replace('"required":[]','"required":[],"required":[]');
      if(key==='boardguard-v4-large-project') return 'x'.repeat(1024*1024+1);
      if(key==='boardguard-v4-legacy-project') {
        const clean=savedFor('legacy-project'); return clean+' '.repeat(287093-clean.length);
      }
      if(key==='boardguard-v4-legitimate-rules') return JSON.stringify({base:{...nonemptyBase,project:'legitimate-rules'},policy:nonemptyPolicy});
      if(key==='boardguard-v4-unreadable-project') return '[';
      return key==='boardguard-v4-'+old ? JSON.stringify({base,policy}) : undefined;
    },
    setExtensionUserConfig: async (...args)=>{writes.push(args);return true;}
  }
};
runInNewContext(js,{document,eda,Option,TextEncoder,setTimeout});
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(get('project').title,old);
assert.equal(get('run').disabled,false);
assert.equal(get('value').maxLength,2048);
assert.ok(get('part').children.some(o=>o.textContent.includes('原理图') && o.textContent.includes(' / 页 ')));
get('part').value='0';
get('value').value='x'.repeat(2049);
await get('add').onclick();
assert.equal(get('rules').children.length,0);
assert.match(get('notice').textContent,/目标值最多 2048/);
assert.equal(writes.length,0);
get('part').value=''; get('value').value=''; get('value').oninput();
get('summary').className='pass'; get('summary').textContent='old report';
failFocus=true;
await get('refresh').onclick();
assert.equal(get('summary').textContent,'');
assert.equal(get('summary').className,'');
assert.equal(get('run').disabled,true);
failFocus=false;
await get('refresh').onclick();
active=other;
await get('save').onclick();
assert.equal(writes.length,0);
assert.equal(get('run').disabled,true);
assert.equal(get('summary').textContent,'');
assert.equal(get('notice').className,'error');
assert.equal(get('project').title,old);
assert.equal(get('refresh').disabled,false);
switchAfterRead=true;
await get('refresh').onclick();
assert.equal(get('project').title,old);
assert.equal(get('save').disabled,true);
assert.equal(get('notice').className,'error');
switchAfterRead=false;
await get('refresh').onclick();
assert.equal(get('run').disabled,false);
active=other;
await get('refresh').onclick();
assert.equal(get('project').title,other);
assert.equal(get('policy').hidden,true);
assert.equal(get('run').disabled,true);
assert.equal(get('capture').disabled,false);
assert.equal(get('rules').children.length,0);
assert.equal(writes.length,0);
assert.deepEqual(reads,['boardguard-v4-'+old,'boardguard-v4-'+other,'boardguard-v4-'+other]);
active='large-project';
await get('refresh').onclick();
assert.equal(get('project').title,'large-project');
assert.equal(get('notice').className,'error');
assert.match(get('notice').textContent,/1 MiB.*v4-capture/);
assert.equal(get('capture').disabled,false);
assert.equal(get('run').disabled,true);
active='legacy-project';
await get('refresh').onclick();
assert.equal(get('project').title,'legacy-project');
assert.match(get('storage').textContent,/只读恢复/);
assert.equal(get('run').disabled,false);
assert.equal(get('save').disabled,true);
await get('save').onclick();
assert.equal(writes.length,0);
active='unreadable-project';
await get('refresh').onclick();
assert.match(get('notice').textContent,/JSON 格式无效/);
assert.equal(get('capture').disabled,false);
assert.equal(get('run').disabled,true);
assert.equal(get('save').disabled,true);
get('summary').textContent='old report';
get('summary').className='pass';
active='failed-read-project';
failRead=true;
await get('refresh').onclick();
assert.equal(get('project').title,'failed-read-project');
assert.equal(get('summary').textContent,'');
assert.equal(get('summary').className,'');
assert.match(get('storage').textContent,/配置读取失败.*内存/);
assert.equal(get('capture').disabled,false);
assert.equal(get('run').disabled,true);
assert.equal(get('save').disabled,true);
switchAfterRead=true;
active='different-failed-read';
await get('refresh').onclick();
assert.equal(get('project').title,'failed-read-project');
assert.equal(get('capture').disabled,true);
assert.equal(get('run').disabled,true);
assert.equal(writes.length,0);
failRead=false; switchAfterRead=false; active='legitimate-rules';
await get('refresh').onclick();
assert.ok(nonemptyPolicy.required.length>0);
assert.equal(get('rules').children.length,nonemptyPolicy.required.length);
assert.ok(get('rules').children[0].children[0].includes("UID "+nonemptyPolicy.required[0].uid));
assert.equal(get('run').disabled,false);
assert.equal(get('save').disabled,false);
active='conflicting';
await get('refresh').onclick();
assert.equal(get('run').disabled,true);
assert.equal(get('save').disabled,true);
assert.equal(get('capture').disabled,false);
assert.match(get('notice').textContent,/重复字段/);
assert.equal(writes.length,0);
console.log('Packaged UI regression: stale report cleared; races blocked; valid legacy record recovered read-only; config failure preserves manual capture; overlength goals refused; selects show page and schematic.');
"""
with tempfile.TemporaryDirectory(prefix="bg-panel-context-") as temp:
    data=Path(temp)/"input.json"
    data.write_text(json.dumps(inputs,ensure_ascii=False),encoding="utf-8")
    script=Path(temp)/"runner.mjs"
    script.write_text(runner,encoding="utf-8")
    subprocess.run(["node",str(script),str(data)],check=True)
