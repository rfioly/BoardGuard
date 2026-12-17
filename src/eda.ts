import { decodeUtf8, parseStrictJson } from "./strict-json.ts";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { probeCode } from "./eda-probe.ts";
import { pinProbeCode } from "./eda-pins-probe.ts";
import { assignedPinIdentifier, pinIdentifier, type PinSnapshot } from "./pins.ts";

import { isBom, bomProjection, type Bom } from "./bom.ts";

type Obj = Record<string, unknown>;
type Component = {ref: string; kind: string; value: string; bom?: Bom};
type Page = {id: string; components: Component[]};
type Manifest = { ids: string[]; owners: Map<string,string> };
type Snapshot = {
  schemaVersion: 2; source: "eda"; sha256: string; expectedPages: string[]; pages: Page[];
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
  let response: unknown;
  try {
    const raw = await run(args);
    response = parseStrictJson(raw);
  } catch {
    // execFile errors may contain a whole command, local paths or raw EDA logs.
    throw new CaptureError("EDA " + stage + " 执行失败、超时或返回了无效 JSON");
  }
  check(object(response) && response.ok === true && object(response.value), "EDA " + stage + " 未成功返回结果");
  return response.value;
}

function projection(data: Obj, manifest: Manifest, collectBom = false) {
  check(id(data.project) && Array.isArray(data.expectedPages) && data.expectedPages.every(id) &&
    JSON.stringify([...data.expectedPages].sort()) === JSON.stringify(manifest.ids), "打开的工程与磁盘图页清单不一致");
  check(Array.isArray(data.pages) && data.pages.length === manifest.ids.length, "图页读取不完整");
  const pages: Page[] = [];
  const signature: string[] = [data.project];
  for (const p of data.pages) {
    check(object(p) && id(p.id) && Array.isArray(p.parts) && p.parts.length > 0, "图页缺失或未读到元件");
    check(id(p.schematic) && manifest.owners.get(p.id) === p.schematic, "图页所属原理图不一致");
    check(typeof p.skipped === "number" && Number.isSafeInteger(p.skipped) && p.skipped >= 0 &&
      p.total === p.skipped + p.parts.length, "图页图元统计不完整");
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
      const kind = /^R\d+$/i.test(ref) ? "resistor" : "part";
      // Pins and DRC share the inventory probe, not the BOM decision.
      if (collectBom) check(isBom(part.bom), "器件 BOM 观测结构不完整");
      const bom = collectBom ? part.bom as Bom : undefined;
      components.push({ref, kind, value, ...(bom ? {bom} : {})});
      rows.push(JSON.stringify([part.primitive, ref, value, bomProjection(bom)]));
    }
    components.sort((a,b) => compare(a.ref,b.ref) || compare(a.value,b.value));
    pages.push({id:p.id, components});
    signature.push(JSON.stringify([p.id, p.total, rows.sort()]));
  }
  pages.sort((a,b) => compare(a.id,b.id));
  check(pages.every((p,i) => p.id === manifest.ids[i]), "图页重复或覆盖不全");
  return {pages, signature:JSON.stringify(signature.sort())};
}

// Keep the two collectors on the same verified headless session lifecycle.
async function readCopy<T extends {signature:string}>(
  file: string, run: Runner, code: string, project: (data: Obj) => T,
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
      await call(run, "invoke", "--session", session, "--code", code, "--timeout", "90000"));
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
  for (const [key, s] of Object.entries(sheets)) {
    check(object(s) && id(s.uuid) && s.uuid === key && id(s.schematic_uuid), "磁盘图页标识无效");
    const sch = schematics[s.schematic_uuid];
    check(object(sch) && sch.uuid === s.schematic_uuid, "磁盘图页归属不明");
    owners.set(key, s.schematic_uuid);
  }
  check(owners.size > 0 && new Set(owners.values()).size === Object.keys(schematics).length, "存在没有图页的原理图");
  return {ids:[...owners.keys()].sort(), owners};
}

/** Only the path to the copied project reaches EDA. runner is a test seam. */
async function withCopy<T>(
  projectPath: string, executable: string, runner: Runner | undefined,
  inspect: (file:string, manifest:Manifest, sha256:string, run:Runner) => Promise<T>,
): Promise<T> {
  const run: Runner = runner ?? (async args => {
    check(isAbsolute(executable) && /^lceda-pro(?:\.exe)?$/i.test(basename(executable)), "请指定官方 EDA CLI 绝对路径");
    const {stdout} = await exec(executable, args, {
      encoding:"buffer", timeout:100_000, maxBuffer:16_000_000, windowsHide:true, shell:false,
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

export async function collectEda(projectPath: string, executable: string, runner?: Runner): Promise<Snapshot> {
  return withCopy<Snapshot>(projectPath, executable, runner, async (file, manifest, sha256, run) => {
    const {pages} = await readCopy(file, run, probeCode, data => projection(data, manifest, true));
    return {schemaVersion:2, source:"eda", sha256, expectedPages:manifest.ids, pages};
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
