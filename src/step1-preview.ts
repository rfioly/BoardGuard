import {extname} from "node:path";
import {compareObservedProjects,previewDetachedSheet,previewLooseProject} from "./l1-reader.ts";

export async function previewDesignInput(path:string){
 const ext=extname(path).toLowerCase();
 if(ext===".epro2"){
  const {previewEpro2}=await import("./epro2.ts");
  return previewEpro2(path);
 }
 if(ext===".esch2")return previewDetachedSheet(path);
 return previewLooseProject(path);
}

export async function compareDesignInputs(base:string,candidate:string){
 return compareObservedProjects(await previewDesignInput(base),await previewDesignInput(candidate));
}
