import {cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const source = fileURLToPath(new URL('./', import.meta.url));
const target = process.argv[2];
const pilot = join(target, 'pilot');
const manifestPath = join(target, 'package.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const mainPath = join(target, 'lib/main.js');
const main = readFileSync(mainPath, 'utf8');
const protocol = 'if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === "1") app.setAsDefaultProtocolClient("dsh");';
const onboarding = 'if (!enteredWorkspace && needsWelcome({';
const aboutVersion = 'applicationVersion: app.getVersion(),';
if (manifest.version !== '0.2.2-rc.5' || !main.includes(protocol) || !main.includes(onboarding) || !main.includes(aboutVersion)) {
  throw new Error('The native pilot requires the stock DSH Desktop 0.2.2-rc.5 archive.');
}

mkdirSync(pilot, {recursive: true});
for (const file of ['desktop.mjs', 'renderer.js', 'fixture.mjs']) cpSync(join(source, file), join(pilot, file));
delete manifest.dshMandatoryUpdatePolicy;
manifest.main = 'pilot/desktop.mjs';
manifest.dshDesktopAppId = 'local.dsh.liquid-glass-pilot';
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(mainPath, main
  .replace(protocol, '')
  .replace(onboarding, 'if (false && !enteredWorkspace && needsWelcome({')
  .replace(aboutVersion, 'applicationVersion: app.getVersion() + " (Liquid Glass)",'));
const preload = join(target, 'lib/preload-app.cjs');
writeFileSync(preload, readFileSync(preload, 'utf8') +
  '\n;(() => {\n' + readFileSync(join(source, 'bridge.cjs'), 'utf8') + '\n})();\n');
