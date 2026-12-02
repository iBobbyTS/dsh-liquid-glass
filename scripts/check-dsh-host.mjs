import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// This process runs using the official Desktop Electron executable in its CLI (Node) mode.
const [mode, resources, projectDir, name] = process.argv.slice(2);
const runtimeDir = join(resources, 'app.asar', 'dsh');
const installAnchor = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
const require = createRequire(installAnchor);
const load = specifier => import(pathToFileURL(require.resolve(specifier)));
const {initProfile, loadLayeredEnv, loadProfileDirectory} = await load('@deepseek-ai/dsh-app-boot');

if (mode === 'init') {
  const {PROFILE_TEMPLATES} = await load('@deepseek-ai/dsh-official-bundles');
  initProfile(projectDir, PROFILE_TEMPLATES.web.bundles);
} else {
  assert.equal(mode, 'serve');
  const {runProfile} = await load('@deepseek-ai/dsh/profile-boot');
  const {readPluginInventory} = await load('@deepseek-ai/dsh-host-plugin-inventory');
  const profile = loadProfileDirectory('dsh', projectDir, installAnchor);
  const {ctx, shutdown} = await runProfile({
    environment: loadLayeredEnv('dsh'),
    profile: 'desktop',
    resolvedProfile: {profile, installAnchor},
    patchFiles: [],
    args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
  });
  try {
    const {entries} = await readPluginInventory(ctx);
    const rows = entries.filter(row => row.moduleName === name);
    assert.equal(rows.length, 1, `Host inventory must contain one row for ${name}`);
    assert.equal(rows[0].fiberPhase, 'active', rows[0].diagnostic ?? `Host plugin ${name} did not activate`);
    for (const [language, locale] of [['zh-CN', 'zh'], ['en', 'en'], ['ja', 'en']]) {
      const path = `locale/detail.${locale}.md`;
      const markdown = readFileSync(join(projectDir, 'node_modules', name, path), 'utf8');
      assert.deepEqual(await ctx.pluginManager.readBundleDetail(name, language), {status: 'found', origin: 'locale', path, markdown});
    }
    console.log('DSH reads the short plugin detail for Chinese, English and the English fallback.');
    const url = ctx.connection.authenticatedUrl(`${ctx.webServer.protocol}//127.0.0.1:${ctx.webServer.port}`);
    const disconnected = once(process, 'disconnect');
    process.send({url});
    await disconnected;
  } finally {
    await shutdown.shutdown(0);
  }
}
