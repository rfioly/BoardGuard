"""Opt-in test. Execute only a trusted, locally built BoardGuard bundle.
Runs the actual panel script against a private EDA copy. No installation or config writes.
"""
from pathlib import Path
import json, os, re, shutil, subprocess, sys, tempfile, zipfile, hashlib

root = Path(__file__).resolve().parents[1]
exe = Path(sys.argv[1]).resolve()
assert exe.name.lower() in ("lceda-pro","lceda-pro.exe")
version = json.loads((root / "extension/extension.json").read_text(encoding="utf-8-sig"))["version"]
bundle = root / f"extension/boardguard_v{version}.eext"
with zipfile.ZipFile(bundle) as z:
    assert z.testzip() is None
    html = z.read("iframe/index.html").decode()
    manifest = json.loads(z.read("extension.json"))
    assert manifest["headerMenus"]["sch"][0]["menuItems"][0]["registerFn"] == "openReview"
    assert b"edaEsbuildExportName" in z.read("dist/index.js")
js = html.split("<script>")[1].split("</script>")[0]
ids = re.findall(r'\bid="([^"]+)"',html)
def call(*args):
    proc = subprocess.run([str(exe), *map(str,args)], capture_output=True, timeout=140,
                          creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    if proc.returncode:
        raise RuntimeError((proc.stdout+proc.stderr).decode(errors='replace')[:1400])
    data=json.loads(proc.stdout)
    if not data["ok"]:
        raise RuntimeError(data.get("error"))
    return data["value"]

setup = """
let pr;
for(let n=0;n<10;n++) {
  if(await eda.dmt_Project.waitForReady(undefined,2000)) pr=await eda.dmt_Project.getCurrentProjectInfo();
  if(pr)break;
  await new Promise(resolve=>setTimeout(resolve,500));
}
if(!pr)throw Error('Project readiness');
const start='e9f1122f3aa4596f', tab=await eda.dmt_EditorControl.openDocument(start);
await eda.dmt_EditorControl.waitForDocumentReady(tab,15000);
const actualDom=typeof DOMParser==='function' && typeof Option==='function';
class Element {
  value=''; checked=false; children=[]; textContent=''; className='';
  replaceChildren(...items){this.children=items;this.value='';this.textContent=''}
  add(i){this.children.push(i)}
  append(...items){this.children.push(...items)}
}
const nodes=Object.fromEntries(IDS.map(id=>[id,new Element()]));
const pageDom=actualDom?new DOMParser().parseFromString(HTML,'text/html'):{
  getElementById:id=>nodes[id],createElement:()=>new Element(),querySelectorAll:()=>Object.values(nodes)
};
const get=id=>pageDom.getElementById(id);
const fakeStorage={getExtensionUserConfig:()=>undefined};
const api={sys_Storage:fakeStorage};
for(const name of ['dmt_Project','dmt_EditorControl','dmt_SelectControl','sch_Document','sch_PrimitiveComponent','sch_Netlist','sch_SelectControl'])api[name]=eda[name];
return await (async function(eda,document,Option){
"""
exercise = """
const delay=()=>new Promise(resolve=>setTimeout(resolve,25));
for(let i=0;i<120 && get('capture').disabled;i++)await delay();
async function click(id){
 const btn=get(id);
 if(btn.disabled)throw Error(id+' disabled: '+get('notice').textContent);
 await btn.onclick();
 if(get('notice').className==='error')throw Error(id+' '+get('notice').textContent);
}
await click('capture');
get('confirm').checked=true;await get('confirm').onchange();
await click('run');
const initial=get('summary').className;
const option=Array.from(get('part').children).find(o=>o.textContent.includes('BoardGuard_R.2'));
get('part').value=option.value;get('part').onchange();
get('value').value='2kΩ';get('value').oninput();
await click('add');
get('confirm').checked=true;await get('confirm').onchange();
await click('run');
const status=get('summary').className,coverage=get('coverage').textContent;
const origin=(await eda.dmt_SelectControl.getCurrentDocumentInfo()).uuid;
const item=get('findings').children[0];
const jump=Array.from(item.children).find(el=>el.textContent.includes('定位到画布'));
await jump.onclick();
return {initial,status,coverage,origin,actualDom,notice:get('notice').textContent,
  page:(await eda.dmt_SelectControl.getCurrentDocumentInfo()).uuid,
  ids:await eda.sch_SelectControl.getAllSelectedPrimitives_PrimitiveId()};
})(api,pageDom,actualDom?Option:class {constructor(t,v){this.textContent=t;this.value=v}});
"""
with tempfile.TemporaryDirectory(prefix="bg-panel-") as temp:
    project=Path(temp)/"split"
    shutil.copytree(root/"examples/v4/split",project)
    file=project/"boardguard-divider.eprj3"
    code=Path(temp)/"smoke.js"
    code.write_text("const IDS="+json.dumps(ids)+",HTML="+json.dumps(html.split("<script>")[0])+";\n"+setup+js+exercise,encoding="utf-8")
    session=call("open","--headless","true","--path",file)
    assert session["headless"] and session["sessionId"] and Path(session["path"]).resolve()==file.resolve()
    try:
        result=call("invoke","--session",session["sessionId"],"--code-file",code,"--timeout","110000")
        result["packageSha256"]=hashlib.sha256(bundle.read_bytes()).hexdigest()
        print(json.dumps(result,ensure_ascii=True,indent=2))
        assert result["initial"]=="pass" and result["status"]=="block"
        assert result["origin"]=="e9f1122f3aa4596f" and result["page"]=="038bd8419c89c281"
        assert result["ids"]==["2fe4331850121551"] and "已定位" in result["notice"]
    finally:
        call("session","close","--session",session["sessionId"],"--destroy")