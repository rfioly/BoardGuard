// This review exposes only a narrower conclusion. Its shape deliberately
// cannot be mistaken for a legacy result.json or used as a PCB signoff.
import { bindDesignPolicy, deriveObservedSchematicAnchor } from "./design-anchor.ts";
import { collectEda, identifyEdaProject } from "./eda.ts";
import { applyDeviceReview, inspectDevicePair } from "./device-review.ts";
import { review } from "./review.ts";

type NativePair={base:string;candidate:string;executable:string};
const noProjectDecision = {
 projectVerdict:"not-issued",
 fullProjectApproval:false,
 authority:"observed-schematic-fields-only",
} as const;

export async function reviewBoundDesign(rawPolicy:unknown,request:NativePair){
 const bound=await bindDesignPolicy(rawPolicy,{project:request.base,executable:request.executable});
 const meta={...noProjectDecision,scope:bound.scope,excluded:bound.excluded,
  baseRawSha256:bound.observedBaselineRawSha256,baseDesignSha256:bound.observedDesignSha256};
 if(bound.status!=="ready")
  return {...meta,scopeVerdict:"review" as const,reason:bound.reason};
 const candidate=await collectEda(request.candidate,request.executable,undefined,{deviceAware:true});
 // No acceptance report if either source moved while the pair was collected.
 const rawBase=await identifyEdaProject(request.base);
 const rawCandidate=await identifyEdaProject(request.candidate);
 if(rawBase.sha256!==bound.snapshot.sha256||rawCandidate.sha256!==candidate.sha256)
   throw Error("设计范围审查期间工程发生变化，本次结果已作废");
 const observed=deriveObservedSchematicAnchor(candidate);
 if(observed.status!=="observed")
  return {...meta,candidateRawSha256:candidate.sha256,scopeVerdict:"review" as const,reason:observed.reason};
 const policy=bound.runtimePolicy;
 const comparison=review(bound.snapshot,candidate,policy);
 const authorized=new Set(comparison.findings.filter(f=>f.type==="replacement-target-met"&&f.severity==="info")
   .map(f=>JSON.stringify([f.page,f.ref])));
 const options=policy.schemaVersion===2?{...policy,replacements:policy.replacements.filter(
    x=>authorized.has(JSON.stringify([x.page,x.ref]))) }:policy;
 const observations=inspectDevicePair(bound.snapshot,candidate,options);
 const assessed=applyDeviceReview(comparison,observations,bound.snapshot,candidate,policy);
 return {...meta,candidateRawSha256:candidate.sha256,candidateDesignSha256:observed.designSha256,
   scopeVerdict:assessed.status==="pass"?"within-scope" as const:assessed.status,
   observedParts:observed.parts,observedPages:observed.pages,pageLabels:observations.pageLabels,
   checked:assessed.coverage,findings:assessed.findings};
}
