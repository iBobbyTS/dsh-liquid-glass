import {cpSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import upstream from './upstream.json' with {type: 'json'};

const source = fileURLToPath(new URL('./', import.meta.url));
const [, , target, embedPlugins = 'true'] = process.argv;
const pilot = join(target, 'pilot');
const manifestPath = join(target, 'package.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const mainPath = join(target, 'lib/main.js');
const main = readFileSync(mainPath, 'utf8');
const protocol = 'if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === "1") app.setAsDefaultProtocolClient("dsh");';
const onboarding = 'if (!enteredWorkspace && needsWelcome({';
const aboutVersion = 'applicationVersion: app.getVersion(),';
const mainStart = 'async function main() {';
if (manifest.version !== upstream.version || !main.includes(protocol) || !main.includes(onboarding) ||
    !main.includes(aboutVersion) || !main.includes(mainStart)) {
  throw new Error(`The native pilot requires the stock DSH Desktop ${upstream.version} archive.`);
}

function patchFile(path, anchor, replacement) {
  const file = join(target, path);
  const code = readFileSync(file, 'utf8');
  if (code.indexOf(anchor) < 0 || code.indexOf(anchor) !== code.lastIndexOf(anchor)) {
    throw new Error(`The DSH runtime no longer matches the Liquid Glass patch in ${path}.`);
  }
  writeFileSync(file, code.replace(anchor, replacement));
}

// Preserve the active desktop Profile, including during reloads.
const runtime = 'dsh/node_modules/@deepseek-ai';
const load = 'const profile = loadProfileDirectory("dsh", projectDir, installAnchor);';
patchFile(`${runtime}/dsh-desktop-host/lib/index.js`, load,
  `process.env.DSH_LIQUID_GLASS_PROFILE = projectDir;\n\t${load}`);
// Pass embedded bundles through normal resolution, ahead of the user patch.
if (embedPlugins === 'true') {
  const installManifestPath = join(target, runtime, 'dsh/package.json');
  const installManifest = JSON.parse(readFileSync(installManifestPath, 'utf8'));
  const embedded = ['@local/dsh-liquid-glass', '@local/hatch-dsh-theme-cyrene-reverie'].filter(name => {
    const path = join(target, 'dsh/node_modules', name, 'package.json');
    if (!existsSync(path)) return false;
    installManifest.dependencies[name] = JSON.parse(readFileSync(path, 'utf8')).version;
    return true;
  });
  if (!embedded.includes('@local/dsh-liquid-glass')) throw new Error('The embedded Liquid Glass bundle is missing.');
  writeFileSync(installManifestPath, JSON.stringify(installManifest, null, 2) + '\n');

  const bundles = 'const bundles = dropRetiredBundles(dir, readProfileManifest(binName, dir)).dsh?.profile?.bundles ?? [];';
  patchFile(`${runtime}/dsh-app-boot/lib/index.js`, bundles, `let ${bundles.slice(6)}
  if (process.env.DSH_LIQUID_GLASS_PROFILE === dir) {
    bundles = [...new Set([...bundles, ...${JSON.stringify(embedded)}])];
  }`);
}
const writeRoot = 'if (resolvedProfile !== void 0) writeFileSync(join(profile.dir, PROFILE_ROOT_FILENAME), PROFILE_ROOT_CONFIG);';
patchFile(`${runtime}/dsh/lib/profile-boot-QhDEDXsF.js`, writeRoot,
  'if (resolvedProfile !== void 0 && (process.env.DSH_LIQUID_GLASS_PROFILE !== profile.dir || ' +
  '!existsSync(join(profile.dir, PROFILE_ROOT_FILENAME)))) writeFileSync(join(profile.dir, PROFILE_ROOT_FILENAME), PROFILE_ROOT_CONFIG);');

mkdirSync(pilot, {recursive: true});
for (const file of ['desktop.mjs', 'renderer.js', 'fixture.mjs']) cpSync(join(source, file), join(pilot, file));
delete manifest.dshMandatoryUpdatePolicy;
manifest.main = 'pilot/desktop.mjs';
manifest.dshDesktopAppId = 'local.dsh.liquid-glass-pilot';
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(mainPath, main
  .replace(protocol, '')
  .replace(mainStart, `${mainStart}\n\tif (process.env.DSH_GLASS_PILOT_TEST === "1") await (await import("../pilot/fixture.mjs")).initializeFixture();`)
  .replace(onboarding, 'if (process.env.DSH_GLASS_PILOT_TEST !== "1" && !enteredWorkspace && needsWelcome({')
  .replace(aboutVersion, 'applicationVersion: app.getVersion() + " (Liquid Glass)",'));
const preload = join(target, 'lib/preload-app.cjs');
writeFileSync(preload, readFileSync(preload, 'utf8') +
  '\n;(() => {\n' + readFileSync(join(source, 'bridge.cjs'), 'utf8') + '\n})();\n');
