import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join, relative, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';

export async function checkArchive(root, scratch, sourceFiles) {
  const sourceManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const script of ['prepare', 'prepack', 'preinstall', 'install', 'postinstall', 'prepublish', 'build']) {
    assert.ok(!Object.hasOwn(sourceManifest.scripts ?? {}, script), `Package must ship without the ${script} script`);
  }
  const [result] = JSON.parse(execFileSync('npm', [
    'pack', '--json', '--pack-destination', scratch, '--cache', join(scratch, 'npm-cache'),
  ], {cwd: root, encoding: 'utf8'}));
  const archive = join(scratch, result.filename);
  const packagingFiles = sourceManifest.files.filter(path => path.startsWith('desktop/'));
  const detailFiles = ['locale/en.json', 'locale/zh.json', 'locale/detail.en.md', 'locale/detail.zh.md'];
  const expected = new Set(['package.json', 'README.md', 'THIRD-PARTY-NOTICES.txt', 'cordis.patch.yml', ...detailFiles, ...sourceFiles, ...packagingFiles]);
  const entries = execFileSync('tar', ['-tzf', archive], {encoding: 'utf8'}).trim().split('\n');
  assert.deepEqual(entries.sort(), [...expected].map(file => `package/${file}`).sort(), 'Packaged file list differs');
  const extracted = join(scratch, 'archive');
  mkdirSync(extracted);
  execFileSync('tar', ['-xzf', archive, '-C', extracted]);
  const packageDir = join(extracted, 'package');
  for (const file of expected) {
    assert.deepEqual(readFileSync(join(packageDir, file)), readFileSync(join(root, file)), `Archived ${file} differs`);
  }

  function packagedPath(value, label, base = packageDir) {
    assert.equal(typeof value, 'string', `${label} is missing`);
    const file = resolve(base, value);
    assert.ok(expected.has(relative(packageDir, file)), `${label} points outside the packaged files: ${value}`);
    return file;
  }

  const manifestPath = join(packageDir, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.dsh?.client?.platform, 'web');
  packagedPath(manifest.dsh?.bundle?.patch, 'dsh.bundle.patch');
  const host = packagedPath(manifest.exports?.['.'], 'exports["."]');
  const client = packagedPath(manifest.exports?.['./client'], 'exports["./client"]');
  assert.equal(packagedPath(manifest.main, 'main'), host);
  const require = createRequire(manifestPath);
  assert.equal(require.resolve(manifest.name), host);
  assert.equal(require.resolve(`${manifest.name}/client`), client);
  assert.equal(require.resolve(`${manifest.name}/package.json`), manifestPath);
  assert.equal(typeof (await import(pathToFileURL(host))).apply, 'function', 'Archived Host does not export apply');

  let registration;
  const clientCode = readFileSync(client, 'utf8');
  runInNewContext(clientCode, {window: {__ModuleLoader__: {load(value) { registration = value; }}}}, {timeout: 2000});
  assert.equal(registration?.id, manifest.name, 'Client registration ID differs from the archived package name');
  assert.equal(typeof registration?.factory, 'function');
  for (const entry of [host, client]) {
    const code = readFileSync(entry, 'utf8');
    const mapping = packagedPath(code.match(/\/\/# sourceMappingURL=(.+)$/m)?.[1], 'sourceMappingURL', dirname(entry));
    const {sources} = JSON.parse(readFileSync(mapping, 'utf8'));
    for (const source of sources) packagedPath(source, 'sourcemap source', dirname(mapping));
  }
  const documents = ['README.md'];
  for (const locale of ['en', 'zh']) {
    const {meta} = JSON.parse(readFileSync(join(packageDir, 'locale', `${locale}.json`), 'utf8'));
    assert.equal(meta?.detail, `locale/detail.${locale}.md`);
    documents.push(meta.detail);
  }
  for (const document of documents) {
    const file = packagedPath(document, 'documentation');
    for (const [, href] of readFileSync(file, 'utf8').matchAll(/\]\(([^\s)]+)\)/g)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(href)) continue;
      packagedPath(decodeURIComponent(href.split(/[?#]/, 1)[0]), `${document} link`, dirname(file));
    }
  }
  console.log(`Checked ${result.filename}: archived manifest, bundle patch, Host, Client, sourcemaps and documentation.`);
  return {archive, manifest};
}
