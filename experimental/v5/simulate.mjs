import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
export function simulateRC(model,python='python') {
 const result=spawnSync(python,[fileURLToPath(new URL('./rc_spice.py',import.meta.url))],{input:JSON.stringify(model),encoding:'utf8',timeout:30000,maxBuffer:1024*1024,windowsHide:true,shell:false});
 if(result.status!==0||result.error)throw Error('NGspice unavailable or unsupported RC result');
 return JSON.parse(result.stdout);
}
