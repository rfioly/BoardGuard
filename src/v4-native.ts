import { captureActive } from "./v4-capture.ts";
import { parseStrictJson } from "./strict-json.ts";
import { ratingKeys } from "./device-capture.ts";
import { readV4Copy } from "./eda.ts";

// Node 24 strips the TypeScript annotations. The only injected values are our
// own functions and fixed property allowlist, never data from either project.
const probe = "const ratingKeys="+JSON.stringify(ratingKeys)+";\n"+
  parseStrictJson.toString()+"\nreturn await ("+captureActive.toString()+")(eda);";

export async function collectV4(project:string, executable:string, runner?:(args:string[])=>Promise<string>) {
  return readV4Copy(project,executable,probe,runner);
}
