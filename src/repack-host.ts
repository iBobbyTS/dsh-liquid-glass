import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {constants, existsSync, realpathSync} from 'node:fs';
import {access, lstat, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {basename, delimiter, dirname, isAbsolute, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import type {RepackState} from './repack-contract.js';

const exec = promisify(execFile);
const desktopDir = fileURLToPath(new URL('../desktop/', import.meta.url));
const plist = '/usr/libexec/PlistBuddy';
const stockRequirement = 'anchor apple generic and identifier "com.deepseek.dsh" and certificate leaf[subject.OU] = "NAN929V4UM"';

interface DesktopPaths {app: string; profile: string}
interface PendingRepack {id: string; app: string}
const stagingName = '.dsh-liquid-glass-repack';
const marker = 'Contents/Resources/dsh-liquid-glass-repack-id';

export function findDesktop(): DesktopPaths | undefined {
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || process.env.ELECTRON_RUN_AS_NODE !== '1') return;
  const contents = dirname(dirname(process.execPath));
  const app = dirname(contents);
  const profile = process.argv[3];
  if (basename(contents) !== 'Contents' || !app.endsWith('.app') ||
      !profile || !isAbsolute(profile) ||
      process.argv[1] !== join(contents, 'Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js')) return;
  try {
    if (realpathSync(profile) === process.cwd()) return {app, profile: process.cwd()};
  } catch { /* A missing profile is not a supported Desktop launch. */ }
}

export function hasRepackTools(): boolean {
  return existsSync(join(desktopDir, 'upstream.json'));
}

async function pendingRepack(staging: string): Promise<PendingRepack | undefined> {
  try {
    if (!(await lstat(staging)).isDirectory()) return;
    const value: unknown = JSON.parse(await readFile(join(staging, '.ready.json'), 'utf8'));
    if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' &&
        /^[a-f0-9]{32}$/.test(value.id) && 'app' in value && typeof value.app === 'string' &&
        isAbsolute(value.app) && value.app.endsWith('.app')) return {id: value.id, app: value.app};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function cleanCompletedRepack({app, profile}: DesktopPaths): Promise<void> {
  const staging = join(profile, stagingName);
  const pending = await pendingRepack(staging);
  if (pending?.app !== app) return;
  const id = await readFile(join(app, marker), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  if (id.trim() === pending.id) await rm(staging, {recursive: true, force: true});
}

async function exists(path: string, flags = constants.F_OK): Promise<boolean> {
  try { await access(path, flags); return true; }
  catch { return false; }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function checkDesktop(app: string): Promise<void> {
  const info = join(app, 'Contents/Info.plist');
  const [{stdout: id}, {stdout: version}, {stdout: osVersion}] = await Promise.all([
    exec(plist, ['-c', 'Print :CFBundleIdentifier', info]),
    exec(plist, ['-c', 'Print :CFBundleShortVersionString', info]),
    exec('/usr/bin/sw_vers', ['-productVersion']),
  ]);
  if (id.trim() !== 'com.deepseek.dsh') throw Error('仅支持转换 DeepSeek 官方桌面 App。');
  if (Number.parseInt(osVersion, 10) < 26) throw Error('原生 Liquid Glass 需要 macOS 26 或更新版本。');
  const upstream: unknown = JSON.parse(await readFile(join(desktopDir, 'upstream.json'), 'utf8'));
  if (!upstream || typeof upstream !== 'object' || !('version' in upstream) || typeof upstream.version !== 'string') {
    throw Error('缺少支持的 DSH 版本配置。');
  }
  if (version.trim() !== upstream.version) throw Error(`当前插件支持 DSH ${upstream.version}，运行中的版本为 ${version.trim()}。`);
  if (await realpath(app) !== app || app.includes('/AppTranslocation/')) {
    throw Error('请先安装官方 App，再从安装目录打开。');
  }
}

async function buildEnvironment(): Promise<NodeJS.ProcessEnv> {
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  const sdk = await exec('/usr/bin/xcrun', ['--sdk', 'macosx', '--show-sdk-version'], {env})
    .then(({stdout}) => Number.parseInt(stdout, 10), () => 0);
  if (sdk < 26) throw Error('请安装带 macOS 26 或更新 SDK 的 Xcode Command Line Tools。');

  const node = [env.DSH_GLASS_NODE, '/opt/homebrew/bin/node', '/usr/local/bin/node',
    ...(env.PATH ?? '').split(delimiter).filter(path => path.startsWith('/')).map(path => join(path, 'node'))];
  const asar = [env.DSH_ASAR_ROOT, join(homedir(), 'Library/Application Support/DSH Liquid Glass/tools/node_modules/@electron/asar'),
    '/opt/homebrew/lib/node_modules/electron-builder/node_modules/@electron/asar'];
  for (const candidate of asar) {
    if (candidate && await exists(join(candidate, 'bin/asar.js'))) { env.DSH_ASAR_ROOT = candidate; break; }
  }
  if (!env.DSH_ASAR_ROOT || !await exists(join(env.DSH_ASAR_ROOT, 'bin/asar.js'))) {
    throw Error('请按本机打包文档安装 @electron/asar@3.2.18。');
  }
  for (const candidate of new Set(node)) {
    if (!candidate || !await exists(candidate, constants.X_OK)) continue;
    const binary = await realpath(candidate);
    if (binary.includes('.app/')) continue;
    const headers = env.DSH_NODE_HEADERS || join(dirname(dirname(binary)), 'include/node');
    if (!await exists(join(headers, 'node_api.h'))) continue;
    const {stdout: version} = await exec(binary, ['-p', 'process.versions.node'], {env, timeout: 3000}).catch(() => ({stdout: ''}));
    const [major, minor] = version.trim().split('.').map(Number);
    const supported = major === 22 && minor >= 18 || major === 24 && minor >= 11 || major > 24;
    if (!supported) continue;
    env.DSH_NODE_HEADERS = headers;
    env.PATH = [dirname(binary), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter);
    return env;
  }
  throw Error('找不到带头文件的 Node.js。请安装文档中列出的版本。');
}

async function prepare(app: string, staging: string, signal: AbortSignal): Promise<void> {
  await checkDesktop(app);
  const env = await buildEnvironment();
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', `-R=${stockRequirement}`, app], {signal})
    .catch(error => { throw Error(`官方 App 签名校验失败。\n${message(error).slice(-500)}`); });
  signal.throwIfAborted();

  const working = await mkdtemp(join(dirname(staging), `${stagingName}-build.`));
  try {
    const id = randomUUID().replaceAll('-', '');
    env.DSH_GLASS_REPACK_ID = id;
    await exec('/bin/bash', [join(desktopDir, 'build-pilot.sh'), app, join(working, basename(app))], {
      env, signal, timeout: 15 * 60_000,
    });
    signal.throwIfAborted();
    await symlink('/Applications', join(working, 'Applications'));
    if (dirname(app) !== '/Applications') await symlink(dirname(app), join(working, '当前安装目录'));
    await writeFile(join(working, '请退出 DeepSeek Harness 后用这个包替换'), '');
    await writeFile(join(working, '.ready.json'), JSON.stringify({id, app} satisfies PendingRepack), {mode: 0o600});
    await rename(working, staging);
  } finally {
    await rm(working, {recursive: true, force: true});
  }
}

export function createRepack({app, profile}: DesktopPaths) {
  const lifetime = new AbortController();
  const staging = join(profile, stagingName);
  let state: RepackState | undefined;
  let detection: Promise<RepackState> | undefined;
  const idle: RepackState = {phase: 'idle', app};
  const repack = {
    async status(): Promise<RepackState> {
      if (state?.phase === 'building') return state;
      const pending = await pendingRepack(staging);
      if (pending) return state?.phase === 'prepared' ? state : {phase: 'prepared', app: pending.app};
      if (state?.phase === 'prepared') state = undefined;
      if (state) return state;
      detection ??= checkDesktop(app).then(
        () => idle,
        error => ({phase: 'unavailable', message: message(error)}),
      );
      return detection;
    },
    async open(): Promise<RepackState> {
      const pending = await pendingRepack(staging);
      if (!pending) return repack.status();
      const result: RepackState = {phase: 'prepared', app: pending.app};
      return exec('/usr/bin/open', ['-a', 'Finder', staging]).then(
        () => result,
        () => ({...result, message: 'Finder 未能打开临时目录，请重试。'}),
      );
    },
    start(): RepackState {
      if (state?.phase === 'building') return state;
      state = {phase: 'building'};
      void (async () => {
        if (!await pendingRepack(staging)) await prepare(app, staging, lifetime.signal);
        return repack.open();
      })().then(
        result => { state = result.phase === 'prepared' && result.message ? result : undefined; },
        error => { state = {phase: 'failed', message: message(error).slice(-1200)}; },
      );
      return state;
    },
    dispose: () => lifetime.abort(),
  };
  return repack;
}
