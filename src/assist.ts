/** Offline import only. A model proposes; a narrow local guard checks its scope.
 * No model-supplied property can become an authorization by itself. */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ohms, type review } from "./review.ts";

import { isBom } from "./bom.ts";

type Snapshot = Parameters<typeof review>[0];
type Policy = Parameters<typeof review>[2];
type Change = Policy["required"][number];
type Obj = Record<string, unknown>;
type Body = {
  schemaVersion: 1; baseSha256: string; request: string; confirmed: false;
  status: "ready" | "clarify"; required: Change[]; questions: string[];
};
export type Draft = Body & {reviewSha256: string};
const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error(why);
}
function exact(x: unknown, keys: string[]): asserts x is Obj {
  check(typeof x === "object" && x !== null && !Array.isArray(x)
    && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k)),
    "草稿数据缺少字段或含未授权字段");
}
function text(x: unknown, length = 255): x is string {
  return typeof x === "string" && x.length > 0 && x.length <= length
    && x === x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(x);
}
function baseline(x: unknown): Snapshot {
  exact(x, ["schemaVersion","source","sha256","expectedPages","pages"]);
  check((x.schemaVersion === 1 || x.schemaVersion === 2) && (x.source === "fixture" || x.source === "eda")
    && typeof x.sha256 === "string" && /^[0-9a-f]{64}$/.test(x.sha256)
    && Array.isArray(x.expectedPages) && x.expectedPages.every(p => text(p))
    && Array.isArray(x.pages), "基线格式错误");
  for (const page of x.pages) {
    exact(page, ["id","components"]);
    check(text(page.id) && Array.isArray(page.components), "基线图页格式错误");
    for (const c of page.components) {
      exact(c, x.schemaVersion === 2 ? ["ref","kind","value","bom"] : ["ref","kind","value"]);
      if (x.schemaVersion === 2) check(isBom(c.bom), "基线 BOM 字段格式错误");
      check(text(c.ref) && text(c.kind) && typeof c.value === "string" && c.value.length <= 2048,
        "基线器件格式错误");
    }
  }
  return x as Snapshot;
}

function readModel(x: unknown, hash: string) {
  exact(x, ["schemaVersion","baseSha256","required","questions"]);
  check(x.schemaVersion === 1 && x.baseSha256 === hash, "草稿版本或基线摘要不符");
  check(Array.isArray(x.required) && x.required.length <= 8 && Array.isArray(x.questions)
    && x.questions.length <= 8 && x.questions.every(q => text(q)), "草稿条目或问题格式错误");
  const required = x.required.map((c: unknown): Change => {
    exact(c, ["page","ref","field","from","to"]);
    check(text(c.page) && text(c.ref) && c.field === "value" && text(c.from) && text(c.to),
      "必改项仅支持明确的器件改值");
    return {page:c.page,ref:c.ref,field:c.field,from:c.from,to:c.to};
  });
  return {required, hasQuestions: x.questions.length > 0};
}

// This is deliberately NOT a free-form intent parser. Match the entire request,
// including the end of each clause. No substring matching, implicit units,
// assumed initial values, or directions inferred from the order of numbers.
const unit = String.raw`\d{1,16}(?:\.\d{1,12})?(?: ?[mkKMG])? ?(?:Ω|Ω|[oO][hH][mM][sS]?)`;
const valueToken = new RegExp("^" + unit + "$");
const pageToken = String.raw`(?:Main|P\d{1,6}|[a-fA-F0-9]{16,64}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})`;
const pageId = new RegExp("^" + pageToken + "$");
const edit = new RegExp(
  "^(?:请)?(?:只|仅)?(?:允许|需)?(?:把|将)? *(?:(" + pageToken + ") *(?:的|上(?:的)?|[:：/ ]))? *" +
  "(R[0-9]{1,8}) *(?:的?(?:电阻值|阻值))? *(?:从|由) *(" + unit + ") *" +
  "(?:改为|改成|改到|改至|调整为|调为|更改为|换成|→|->) *(" + unit + ")$"
);
const keepRest = /^(?:其他|其余)(?:器件|元件|参数|阻值)?(?:均|都)?(?:保持)?(?:不变|不动)$/;
function sentence(request: string) {
  check(typeof request === "string" && text(request.trim(),1024), "请提供单行、非空、至多 1024 字的改版要求");
  return request.trim();
}
type Scope = {changes: Change[]} | {question: string};
function scope(base: Snapshot, request: string): Scope {
  const pages = new Set(base.expectedPages);
  if (!pages.size || pages.size !== base.expectedPages.length || pages.size !== base.pages.length ||
      base.pages.some(p => !pages.delete(p.id) || !p.components.length)) {
    return {question:"基线有图页缺失、重复或为空，请重新采集后起草。"};
  }
  const clauses = request.replace(/[。.]$/,"").split(/[，,；;]/).map(x => x.trim());
  if (keepRest.test(clauses.at(-1)!)) clauses.pop();
  if (!clauses.length || clauses.length > 8) return {question:"请分成 1 到 8 条明确的改值要求。"};
  const changes: Change[] = [];
  for (const clause of clauses) {
    const parsed = edit.exec(clause);
    if (!parsed) return {question:"请写明位号、原阻值、目标阻值和单位，例如「将 P1 的 R1 从 1kΩ 改为 2kΩ」。附注请另存。"};
    const [, requestedPage, ref, from, to] = parsed;
    const matches = base.pages
      .filter(p => !requestedPage || p.id === requestedPage)
      .flatMap(p => p.components.filter(c => c.ref === ref).map(c => ({page:p.id, part:c})));
    if (matches.length !== 1) return {question:"找不到唯一目标，请核实图页 ID 和位号。"};
    const [{page, part}] = matches;
    if (!pageId.test(page) || part.kind !== "resistor" || !valueToken.test(part.value)) {
      return {question:"只接受标准图页 ID 和具有明确单位的电阻值，请核实基线。"};
    }
    if (ohms(from) !== ohms(part.value) || ohms(from) === ohms(to)) {
      return {question:"原阻值与基线不符，或改前改后等值，请核对阻值。"};
    }
    if (changes.some(c => c.page === page && c.ref === ref)) {
      return {question:"同一器件出现多次，请每个位号只给出一条改值要求。"};
    }
    changes.push({page,ref,field:"value",from:part.value,to});
  }
  return {changes};
}

/** Only an explicit projection may leave the local workflow. This does no I/O. */
export function prepareModelInput(base: unknown, request: string) {
  const snapshot = baseline(base);
  const clean = sentence(request);
  const result = scope(snapshot,clean);
  if ("question" in result) throw new Error(result.question);
  const candidates = result.changes.map(({page,ref,field,from}) => ({page,ref,field,from}));
  return {schemaVersion:1 as const,baseSha256:snapshot.sha256,request:clean,candidates};
}

export function prepareDraft(base: unknown, request: string, model: unknown): Draft {
  const snapshot = baseline(base);
  const clean = sentence(request);
  const proposal = model == null ? null : readModel(model,snapshot.sha256);
  const expected = scope(snapshot,clean);
  // Never quote arbitrary model instructions or partially retain an invalid list.
  const question = !proposal ? "未提供模型输出。请导入草稿，或改用人工编写的规则。"
    : "question" in expected ? expected.question
    : proposal.hasQuestions ? "模型提出疑问，请核对位号和阻值后重新起草。"
    : !isDeepStrictEqual(expected.changes,proposal.required) ? "草稿与明确要求不一致，请核对范围、顺序、单位与数值。"
    : null;
  const body: Body = {
    schemaVersion:1,baseSha256:snapshot.sha256,request:clean,confirmed:false,
    status:question ? "clarify" : "ready",required:question ? [] : proposal!.required,
    questions:question ? [question] : [],
  };
  return {...body,reviewSha256:sha256(JSON.stringify(body))};
}

/** Print the reviewed digest to the operator, never accept consent inside the draft.
 * The digest protects the selected revision, not the identity of a reviewer. */
export function confirmDraft(base: unknown, draft: unknown, reviewedSha256: string, confirmed: boolean) {
  check(confirmed === true, "操作者未明确确认，不生成授权");
  exact(draft, ["schemaVersion","baseSha256","request","confirmed","status","required","questions","reviewSha256"]);
  check(draft.status === "ready" && draft.confirmed === false && typeof draft.request === "string",
    "只能确认无待解决问题的未确认草稿");
  const {schemaVersion,baseSha256,required,questions} = draft;
  // Do not trust even a mathematically correct hash on an invalid proposal.
  const replay = prepareDraft(base,draft.request,{schemaVersion,baseSha256,required,questions});
  check(replay.status === "ready" && replay.reviewSha256 === reviewedSha256 && isDeepStrictEqual(draft,replay),
    "草稿内容或复核摘要不符，请重新起草并核对");
  const policy: Policy = {schemaVersion:1,baseSha256:replay.baseSha256,confirmed:true,required:replay.required,allow:[]};
  const record = {
    schemaVersion:1,baseSha256:policy.baseSha256,reviewSha256:reviewedSha256,
    policySha256:sha256(JSON.stringify(policy,null,2)+"\n"),confirmed:true,method:"explicit-review",
  };
  return {policy,record};
}
