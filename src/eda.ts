import { decodeUtf8, parseStrictJson } from "./strict-json.ts";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { probeCode, deviceProbeCode } from "./eda-probe.ts";
import { pinProbeCode } from "./eda-pins-probe.ts";
import { assignedPinIdentifier, pinIdentifier, type PinSnapshot } from "./pins.ts";

import { isBom, bomProjection, type Bom } from "./bom.ts";
import { deviceAwareKind, deviceProjection, isDeviceObservation, isPageObservation, type DeviceObservation, type PageObservation } from "./device-capture.ts";

type Obj = Record<string, unknown>;
type Component = {ref: string; kind: string; value: string; bom?: Bom; device?:DeviceObservation};
type Page = {id: string; components: Component[]} & Partial<PageObservation>;
type Manifest = { ids: string[]; owners: Map<string,string>;
  labels:Map<string,{title:string|null;schematicName:string|null}>; issues:string[] };
type CaptureOptions = {deviceAware?:boolean};
type Snapshot = {
  schemaVersion: 2 | 3; source: "eda"; sha256: string; expectedPages: string[]; pages: Page[];
};
type Runner = (args: string[]) => Promise<string>;
const exec = promisify(execFile);
const object = (x: unknown): x is Obj => x !== null && typeof x === "object" && !Array.isArray(x);
const id = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length < 256 && x === x.trim();
const compare = (a: string, b: string) => a === b ? 0 : a < b ? -1 : 1;
class CaptureError extends Error {}
function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new CaptureError(why);
}

// Hash the *entire* dedicated project folder, independent of its parent path,
// timestamps and directory enumeration order. A record is a JSON line:
// ["d", relativePath] or ["f", relativePath, fileDigest]. No symlinks,
// junctions, device files or extra projects. Copy only regular files, not links.
async function tree(root: string, entry: string, dest?: string): Promise<string> {
  const hash = createHash("sha256");
  let count = 0, bytes = 0, found = false;
  async function visit(path: string, depth: number) {
    check(depth <= 64 && ++count <= 50_000, "工程目录过深或文件过多，请使用独立的工程目录");
    const full = join(root, path);
    const stat = await lstat(full);
    check(!stat.isSymbolicLink(), "不支持含链接的工程目录");
    if (stat.isDirectory()) {
      if (dest) await mkdir(join(dest, path));
      hash.update(JSON.stringify(["d", path]) + "\n");
      for (const name of (await readdir(full)).sort()) {
        await visit(path ? path + "/" + name : name, depth + 1);
      }
      return;
    }
    check(stat.isFile() && stat.nlink === 1, "工程目录中存在特殊文件或硬链接");
    if (/\.eprj\d*$/i.test(path)) {
      check(path === entry && stat.size > 0 && stat.size <= 32_000_000, "工程目录中有多个工程或入口文件无效");
      found = true;
    }
    bytes += stat.size;
    check(bytes <= 1_073_741_824, "工程目录超过 1 GiB，请检查工程目录范围");
    const file = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const digest = createHash("sha256");
    try {
      const current = await file.stat();
      check(current.dev === stat.dev && current.ino === stat.ino && current.size === stat.size, "工程在读取期间发生变化");
      for await (const chunk of file.createReadStream({autoClose:false})) digest.update(chunk);
    } finally {
      await file.close();
    }
    hash.update(JSON.stringify(["f", path, digest.digest("hex")]) + "\n");
    if (dest) await copyFile(full, join(dest, path), constants.COPYFILE_EXCL);
  }
  await visit("", 0);
  check(found, "未找到工程入口文件");
  return hash.digest("hex");
}

async function call(run: Runner, ...args: string[]): Promise<Obj> {
  const stage = args[0] === "session" ? "session close" : args[0];
  let raw: string;
  try { raw = await run(args); } catch (e) {
    // Do not copy paths, commands or raw editor output into user-facing errors.
    if (object(e) && (e.code === "ETIMEDOUT" || e.killed === true))
      throw new CaptureError("EDA " + stage + " 超时（ERR_PROBE_TIMEOUT）");
    if (object(e) && ["EBUSY","EPERM","EACCES"].includes(String(e.code)))
      throw new CaptureError("EDA " + stage + " 权限不足或文件占用（ERR_EDA_ACCESS）");
    throw new CaptureError("EDA " + stage + " 启动或执行失败（ERR_EDA_EXEC）");
  }
  let response: unknown;
  try { response = parseStrictJson(raw); }
  catch { throw new CaptureError("EDA " + stage + " 返回了无效 JSON（ERR_EDA_RESPONSE）"); }
  if (object(response) && response.ok === false &&
      (response.error === "REQUEST_TIMEOUT" ||
       object(response.error) && response.error.code === "REQUEST_TIMEOUT" || response.code === "REQUEST_TIMEOUT"))
    throw new CaptureError("EDA " + stage + " 超时（ERR_PROBE_TIMEOUT）");
  check(object(response) && response.ok === true && object(response.value), "EDA " + stage + " 未成功返回结果（ERR_EDA_RESULT）");
  return response.value;
}

function projection(data: Obj, manifest: Manifest, collectBom = false, deviceAware = false) {
  check(!deviceAware || data.protocol === 3,"新版采集未返回器件观测，未退回旧版判定");
  check(id(data.project) && Array.isArray(data.expectedPages) && data.expectedPages.every(id) &&
    JSON.stringify([...data.expectedPages].sort()) === JSON.stringify(manifest.ids), "打开的工程与磁盘图页清单不一致");
  check(Array.isArray(data.pages) && data.pages.length === manifest.ids.length, "图页读取不完整");
  const pages: Page[] = [];
  const signature: string[] = [data.project];
  for (const p of data.pages) {
    check(object(p) && id(p.id) && Array.isArray(p.parts) && (deviceAware || p.parts.length > 0), "图页缺失或未读到元件");
    check(id(p.schematic) && manifest.owners.get(p.id) === p.schematic, "图页所属原理图不一致");
    check(typeof p.skipped === "number" && Number.isSafeInteger(p.skipped) && p.skipped >= 0 &&
      p.total === p.skipped + p.parts.length, "图页图元统计不完整");
    const labels = manifest.labels.get(p.id);
    const observation = deviceAware && labels ? {...labels,
      issues:Array.isArray(p.issues) ? [...new Set<string>([...p.issues,...manifest.issues])].sort() : p.issues} : undefined;
    if (deviceAware) {
      check(isPageObservation(observation),"图页观测结构不完整");
      check(p.parts.length > 0 || p.emptyProof === "scoped-ids" ||
        p.emptyProof === "frame" && p.skipped > 0 || observation.issues.length > 0,"空页未得到独立佐证");
    }
    const primitives = new Set<string>();
    const rows: string[] = [];
    const components: Component[] = [];
    for (const part of p.parts) {
      check(object(part) && id(part.primitive) && !primitives.has(part.primitive), "图元标识缺失或重复");
      primitives.add(part.primitive);
      const {ref, value} = part;
      check(id(ref) && typeof value === "string" && value.length <= 2048, "元件位号或 Value 不合法");
      // A naming convention, not library/device validation. Never infer Value
      // from a displayed name, model, footprint, BOM or arbitrary properties.
      const kind = deviceAware ? deviceAwareKind(ref) : /^R\d+$/i.test(ref) ? "resistor" : "part";
      // Pins and DRC share the inventory probe, not the BOM decision.
      if (collectBom) check(isBom(part.bom), "器件 BOM 观测结构不完整");
      const bom = collectBom ? part.bom as Bom : undefined;
      if (deviceAware) check(isDeviceObservation(part.device), "器件观测结构不完整");
      const device = deviceAware ? part.device as DeviceObservation : undefined;
      components.push({ref, kind, value, ...(bom ? {bom} : {}), ...(device ? {device} : {})});
      rows.push(JSON.stringify([part.primitive, ref, value, bomProjection(bom), deviceProjection(device)]));
    }
    components.sort((a,b) => compare(a.ref,b.ref) || compare(a.value,b.value));
    const pageObservation = isPageObservation(observation) ? observation : {};
    pages.push({id:p.id, components, ...pageObservation});
    signature.push(JSON.stringify([p.id, p.total, rows.sort(), pageObservation]));
  }
  pages.sort((a,b) => compare(a.id,b.id));
  check(pages.every((p,i) => p.id === manifest.ids[i]), "图页重复或覆盖不全");
  return {pages, signature:JSON.stringify(signature.sort())};
}

// Per-pass allowance for cold project readiness and bounded per-page reads.
export function captureTimeout(pages:number) {
  if (!Number.isSafeInteger(pages) || pages < 1) throw new CaptureError("图页计数无效");
  return Math.min(360_000, Math.max(90_000, 30_000 + 27_000 * pages));
}
// Keep the collectors on the same verified headless session lifecycle.
async function readCopy<T extends {signature:string}>(
  file: string, run: Runner, code: string, project: (data: Obj) => T, budget=90_000,
): Promise<T> {
  const state = await call(run, "doctor");
  check(state.connected === true && state.versionMatch === true && state.resultChannel === true &&
    id(state.bridgeVersion), "EDA 未连接、版本不匹配或结果通道未就绪");
  const info = await call(run, "open", "--headless", "true", "--path", file);
  const session = info.sessionId;
  check(info.headless === true && typeof info.path === "string" && isAbsolute(info.path) &&
    relative(file, info.path) === "" && typeof session === "string" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(session),
    "无法确认临时副本会话归属，未读取或关闭未知会话");
  try {
    const sample = async () => project(
      await call(run, "invoke", "--session", session, "--code", code, "--timeout", String(budget)));
    const first = await sample(), second = await sample();
    check(first.signature === second.signature, "同一工程两次采集结果不一致，拒绝生成快照");
    return first;
  } finally {
    const closed = await call(run, "session", "close", "--session", session, "--destroy");
    check(closed.sessionId === session && closed.status === "closed" && closed.headless === true,
      "无法确认已关闭临时 EDA 会话");
  }
}

// Cross-check the application tree against the *pre-open* copy, so a stable
// but incomplete project tree cannot be certified by two identical reads.
async function diskManifest(file: string): Promise<Manifest> {
  const json: unknown = parseStrictJson(await readFile(file));
  check(object(json) && object(json.profile) && object(json.profile.sheets) &&
    object(json.profile.schematics), "无法校验工程图页清单");
  const {sheets, schematics} = json.profile;
  const owners = new Map<string,string>();
  const labels = new Map<string,{title:string|null;schematicName:string|null}>();
  const metadata = (x:unknown) => typeof x === "string" && x.length <= 512 ? x : null;
  for (const [key, s] of Object.entries(sheets)) {
    check(object(s) && id(s.uuid) && s.uuid === key && id(s.schematic_uuid), "磁盘图页标识无效");
    const sch = schematics[s.schematic_uuid];
    check(object(sch) && sch.uuid === s.schematic_uuid, "磁盘图页归属不明");
    owners.set(key, s.schematic_uuid);
    labels.set(key,{title:metadata(s.title),schematicName:metadata(sch.name)});
  }
  check(owners.size > 0 && new Set(owners.values()).size === Object.keys(schematics).length, "存在没有图页的原理图");
  const sim = json.profile.simSchematics;
  const issues = object(sim) && Object.keys(sim).length ? ["unsupported-project-item:Simulation Schematic"] : [];
  return {ids:[...owners.keys()].sort(), owners, labels, issues};
}

/** Re-check exactly the same full-tree fingerprint used by live capture. */
export async function identifyEdaProject(projectPath:string) {
  try {
    const input=resolve(projectPath);
    check(/\.eprj3$/i.test(input)&&(await lstat(input)).isFile(),"请指定 .eprj3 工程入口文件");
    const source=await realpath(input), root=dirname(source);
    check(!(await lstat(dirname(input))).isSymbolicLink()&&root!==dirname(root),"请使用独立、非链接的工程目录");
    return {source,root,sha256:await tree(root,basename(source))};
  } catch(e) {
    if(e instanceof CaptureError)throw e;
    throw new CaptureError("工程完整摘要读取失败，请检查格式、权限及文件占用");
  }
}

/** Only the path to the copied project reaches EDA. runner is a test seam. */
async function withCopy<T>(
  projectPath: string, executable: string, runner: Runner | undefined,
  inspect: (file:string, manifest:Manifest, sha256:string, run:Runner) => Promise<T>,
): Promise<T> {
  const run: Runner = runner ?? (async args => {
    check(isAbsolute(executable) && /^lceda-pro(?:\.exe)?$/i.test(basename(executable)), "请指定官方 EDA CLI 绝对路径");
    const budget = args[0] === "invoke" ? Number(args.at(-1)) : 90_000;
    check(Number.isSafeInteger(budget) && budget > 0 && budget <= 360_000,"EDA 采集时间预算无效");
    const {stdout} = await exec(executable, args, {
      encoding:"buffer", timeout:budget+10_000, maxBuffer:16_000_000, windowsHide:true, shell:false,
    });
    return decodeUtf8(stdout);
  });
  try {
    const input = resolve(projectPath);
    check(/\.eprj3$/i.test(input) && (await lstat(input)).isFile(), "请指定 .eprj3 工程入口文件");
    const source = await realpath(input);
    const root = dirname(source), entry = basename(source), temp = await realpath(tmpdir());
    const rel = relative(root, temp);
    check(isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep), "临时目录不能位于工程目录内");
    check(!(await lstat(dirname(input))).isSymbolicLink() && root !== dirname(root), "请使用独立、非链接的工程目录");
    const dir = await mkdtemp(join(temp, "boardguard-"));
    const copy = join(dir, basename(root));
    try {
      const sha256 = await tree(root, entry, copy);
      check(sha256 === await tree(copy, entry), "工程副本校验失败");
      const file = join(copy, entry);
      const manifest = await diskManifest(file);
      try {
        return await inspect(file, manifest, sha256, run);
      } finally {
        check(sha256 === await tree(root, entry), "采集期间源工程发生变化，本次快照已作废");
      }
    } finally {
      await rm(dir, {recursive:true, force:true, maxRetries:4, retryDelay:250});
    }
  } catch (e) {
    if (e instanceof CaptureError) throw e;
    throw new CaptureError("工程读取、清单解析或临时副本清理失败，请检查格式、权限及文件占用");
  }
}

export async function collectEda(projectPath: string, executable: string, runner?: Runner,
  options:CaptureOptions = {}): Promise<Snapshot> {
  const deviceAware = options.deviceAware === true;
  return withCopy<Snapshot>(projectPath, executable, runner, async (file, manifest, sha256, run) => {
    const {pages} = await readCopy(file, run, deviceAware ? deviceProbeCode : probeCode,
      data => projection(data, manifest, true, deviceAware),captureTimeout(manifest.ids.length));
    return {schemaVersion:deviceAware ? 3 : 2, source:"eda", sha256, expectedPages:manifest.ids, pages};
  });
}

// Compare two independent inventories: the live symbol pins and the exported
// netlist. Two identical but incomplete netlists alone are not proof of coverage.
function pinProjection(data: Obj, manifest: Manifest) {
  const live = projection(data, manifest);
  check(Array.isArray(data.pages) && data.pages.length === 1 && pinIdentifier(live.pages[0].id),
    "仅能核验单页原理图引脚");
  const expected = new Map<string,Set<string>>();
  const owners = new Map<string,string>();
  for (const {ref, uid, pinNumbers} of data.pages[0].parts) {
    check(assignedPinIdentifier(ref) && !expected.has(ref), "器件位号不明或重复");
    check(id(uid) && !owners.has(uid), "器件唯一标识缺失或重复");
    owners.set(uid, ref);
    check(Array.isArray(pinNumbers) && pinNumbers.length && pinNumbers.every(assignedPinIdentifier) &&
      new Set(pinNumbers).size === pinNumbers.length, "原理图引脚号缺失或重复");
    expected.set(ref, new Set(pinNumbers));
  }

  check(typeof data.netlist === "string", "网表不是 JSON 文本");
  let netlist: unknown;
  try { netlist = parseStrictJson(data.netlist); }
  catch { throw new CaptureError("网表不是有效的 JSON"); }
  check(object(netlist) && netlist.projectId === data.project && object(netlist.components),
    "无法确认网表工程或器件清单");
  const components: PinSnapshot["components"] = [];
  const identities: string[] = [];
  for (const [uid, part] of Object.entries(netlist.components)) {
    check(id(uid) && object(part) && object(part.props) && object(part.pinInfoMap), "无法识别网表器件结构");
    const ref = part.props.Designator;
    check(assignedPinIdentifier(ref) && expected.has(ref) && owners.get(uid) === ref, "网表位号重复或与原理图不一致");
    const remaining = expected.get(ref)!;
    expected.delete(ref);
    identities.push(JSON.stringify([uid,ref]));
    const pins: PinSnapshot["components"][number]["pins"] = [];
    for (const [number, pin] of Object.entries(part.pinInfoMap)) {
      check(object(pin) && number === pin.number && remaining.delete(number),
        "网表引脚重复或与原理图不一致");
      if (pin.props !== undefined) {
        check(object(pin.props) && (!Object.hasOwn(pin.props,"Pin Number") || pin.props["Pin Number"] === number),
          "网表引脚编号冲突");
      }
      // In 4.1.128 an unattached pin exports net:"". A connected *unlabeled*
      // wire still exports an identifier. Never infer this from noConnected,
      // missing fields, null, whitespace, wire labels or the pin name.
      const net = pin.net;
      check(Object.hasOwn(pin,"net") && (net === "" || pinIdentifier(net)), "网表缺少有效的引脚网络观测");
      pins.push({number,net:net === "" ? null : net});
    }
    check(remaining.size === 0, "网表未覆盖器件全部引脚");
    pins.sort((a,b) => compare(a.number,b.number));
    components.push({ref,pins});
  }
  check(expected.size === 0, "网表未覆盖图页全部器件");
  components.sort((a,b) => compare(a.ref,b.ref));
  return {components, signature:JSON.stringify([live.signature,identities.sort(),components])};
}

/** Opt-in, single-page pin capture. No change to the Value snapshot schema. */
export async function collectEdaPins(projectPath: string, executable: string, runner?: Runner): Promise<PinSnapshot> {
  return withCopy<PinSnapshot>(projectPath, executable, runner, async (file, manifest, sha256, run) => {
    check(manifest.ids.length === 1, "引脚采集仅支持单页原理图，多页工程请人工复核");
    const {components} = await readCopy(file, run, pinProbeCode, data => pinProjection(data, manifest));
    return {schemaVersion:1, source:"eda", sha256, page:manifest.ids[0], complete:true, components};
  });
}

/** Opt-in independent schematic DRC. This never changes an authorization verdict. */
export async function collectEdaDrc(projectPath:string, executable:string, runner?:Runner) {
  const {normalizeDrc, drcFailure} = await import("./drc.ts");
  const {drcProbeCode} = await import("./eda-drc-probe.ts");
  try {
    return await withCopy(projectPath, executable, runner, async (file,manifest,sha256,run) => {
      const {drc} = await readCopy(file,run,drcProbeCode,data=>{
        const live=projection(data,manifest);
        const drc=normalizeDrc(data.drc);
        return {drc,signature:JSON.stringify([live.signature,drc])};
      });
      return {schemaVersion:1,sha256,...drc};
    });
  } catch {
    return {schemaVersion:1,sha256:null,...drcFailure()};
  }
}

/** V4 uses the same owned temporary session, independent manifest and two reads. */
export async function readV4Copy(project:string, executable:string, code:string, runner?:Runner) {
  return withCopy(project,executable,runner,async (file,manifest,rawSha256,run) => {
    const {snapshot} = await readCopy(file,run,code,data => {
      check(data.schemaVersion === 4 && id(data.project) && Array.isArray(data.issues) && data.issues.every(id) &&
        Array.isArray(data.pages) && data.pages.length === manifest.ids.length, "V4 快照或图页清单无效");
      const seen = new Set<string>();
      for (const page of data.pages) {
        check(object(page) && id(page.id) && !seen.has(page.id) && id(page.schematic) &&
          manifest.owners.get(page.id) === page.schematic && Array.isArray(page.parts), "V4 图页与磁盘清单不一致");
        seen.add(page.id);
        page.title = manifest.labels.get(page.id)?.title ?? page.title;
      }
      const snapshot = {...data,issues:[...new Set([...data.issues,...manifest.issues])].sort(),rawSha256};
      return {snapshot,signature:JSON.stringify(snapshot)};
    },captureTimeout(manifest.ids.length));
    return snapshot;
  });
}
