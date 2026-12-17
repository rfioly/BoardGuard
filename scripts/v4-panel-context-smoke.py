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
inputs = {
    "js": html.split("<script>", 1)[1].split("</script>", 1)[0],
    "base": json.loads((fixture / "base.json").read_text(encoding="utf-8-sig")),
    "policy": json.loads((fixture / "policy.json").read_text(encoding="utf-8-sig")),
}

runner = r"""
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
const {js,base,policy} = JSON.parse(readFileSync(process.argv[2]));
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
let active = old, writes = [], reads = [], switchAfterRead = false;
const eda = {
  dmt_SelectControl:{getCurrentDocumentInfo:async()=>({documentType:1,parentProjectUuid:active,uuid:'page',tabId:'tab'})},
  sys_Storage:{
    getExtensionUserConfig: async key=>{
      reads.push(key);
      if(switchAfterRead) active=old;
      if(key==='boardguard-v4-large-project') return 'x'.repeat(256*1024+1);
      return key==='boardguard-v4-'+old ? JSON.stringify({base,policy}) : undefined;
    },
    setExtensionUserConfig: async (...args)=>{writes.push(args);return true;}
  }
};
runInNewContext(js,{document,eda,Option,TextEncoder,setTimeout});
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(get('project').title,old);
assert.equal(get('run').disabled,false);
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
assert.match(get('notice').textContent,/256 KiB.*v4-capture/);
assert.equal(get('capture').disabled,false);
assert.equal(get('run').disabled,true);
console.log('Packaged UI context smoke: stale save blocked; race blocked; old baseline preserved on return; no rules carried to new project.');
"""
with tempfile.TemporaryDirectory(prefix="bg-panel-context-") as temp:
    data=Path(temp)/"input.json"
    data.write_text(json.dumps(inputs,ensure_ascii=False),encoding="utf-8")
    script=Path(temp)/"runner.mjs"
    script.write_text(runner,encoding="utf-8")
    subprocess.run(["node",str(script),str(data)],check=True)
