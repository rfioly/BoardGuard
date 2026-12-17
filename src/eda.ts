import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { probeCode } from "./eda-probe.ts";

type Obj = Record<string, unknown>;
type Component = {ref: string; kind: string; value: string};
type Page = {id: string; components: Component[]};
type Manifest = { ids: string[]; owners: Map<string,string> };
type Snapshot = {
  schemaVersion: 1; source: "eda"; sha256: string; expectedPages: string[]; pages: Page[];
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
    response = JSON.parse(raw.trim());
  } catch {
    // execFile errors may contain a whole command, local paths or raw EDA logs.
    throw new CaptureError("EDA " + stage + " 执行失败、超时或返回了无效 JSON");
  }
  check(object(response) && response.ok === true && object(response.value), "EDA " + stage + " 未成功返回结果");
  return response.value;
}

function projection(data: Obj, manifest: Manifest) {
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
      components.push({ref, kind, value});
      rows.push(JSON.stringify([part.primitive, ref, value]));
    }
    components.sort((a,b) => compare(a.ref,b.ref) || compare(a.value,b.value));
    pages.push({id:p.id, components});
    signature.push(JSON.stringify([p.id, p.total, rows.sort()]));
  }
  pages.sort((a,b) => compare(a.id,b.id));
  check(pages.every((p,i) => p.id === manifest.ids[i]), "图页重复或覆盖不全");
  return {pages, signature:JSON.stringify(signature.sort())};
}

async function readCopy(file: string, manifest: Manifest, run: Runner): Promise<Page[]> {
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
    const sample = async () => projection(
      await call(run, "invoke", "--session", session, "--code", probeCode, "--timeout", "90000"), manifest);
    const first = await sample(), second = await sample();
    check(first.signature === second.signature, "同一工程两次采集结果不一致，拒绝生成快照");
    return first.pages;
  } finally {
    const closed = await call(run, "session", "close", "--session", session, "--destroy");
    check(closed.sessionId === session && closed.status === "closed" && closed.headless === true,
      "无法确认已关闭临时 EDA 会话");
  }
}

// Cross-check the application tree against the *pre-open* copy, so a stable
// but incomplete project tree cannot be certified by two identical reads.
async function diskManifest(file: string): Promise<Manifest> {
  const json: unknown = JSON.parse((await readFile(file, "utf8")).trim());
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
export async function collectEda(projectPath: string, executable: string, runner?: Runner): Promise<Snapshot> {
  const run: Runner = runner ?? (async args => {
    check(isAbsolute(executable) && /^lceda-pro(?:\.exe)?$/i.test(basename(executable)), "请指定官方 EDA CLI 绝对路径");
    const {stdout} = await exec(executable, args, {
      encoding:"utf8", timeout:100_000, maxBuffer:16_000_000, windowsHide:true, shell:false,
    });
    return stdout;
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
        const pages = await readCopy(file, manifest, run);
        return {schemaVersion:1, source:"eda", sha256, expectedPages:manifest.ids, pages};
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
