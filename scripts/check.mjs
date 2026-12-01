import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const root = resolve(import.meta.dirname, '..');
const scratch = mkdtempSync(join(tmpdir(), 'liquid-glass-check-'));
try {
  const mode = process.argv[2] ?? 'all';
  const node = (args, cwd = root) => execFileSync(process.execPath, args, {cwd, stdio: 'inherit'});
  if (mode === 'all') {
    for (const tsconfig of ['tsconfig.host.json', 'tsconfig.client.json']) {
      node(['node_modules/typescript/bin/tsc', '-p', tsconfig]);
    }
  }
  if (mode !== 'dist') node(['--test', 'test/client.test.mjs']);
  if (mode !== 'test') {
    for (const file of ['package.json', 'scripts', 'src', 'tsconfig.json', 'tsconfig.client.json']) {
      cpSync(join(root, file), join(scratch, file), {recursive: true});
    }
    symlinkSync(join(root, 'node_modules'), join(scratch, 'node_modules'), 'dir');
    node(['scripts/build-runtime.mjs'], scratch);
    const files = readdirSync(join(scratch, 'lib')).sort();
    assert.deepEqual(readdirSync(join(root, 'lib')).sort(), files);
    for (const file of files) {
      assert.deepEqual(readFileSync(join(root, 'lib', file)), readFileSync(join(scratch, 'lib', file)), file);
    }
    const [archive] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', scratch, '--cache', join(scratch, 'npm-cache')], {cwd: root, encoding: 'utf8'}));
    const contents = new Set(archive.files.map(({path}) => path));
    for (const file of ['package.json', 'cordis.patch.yml', ...files.map(file => `lib/${file}`)]) {
      assert.ok(contents.has(file), `Missing from package: ${file}`);
    }
    for (const file of contents) assert.ok(!file.startsWith('desktop/'), 'Web package must not contain desktop sources');
    console.log('Runtime is reproducible and included in the Web plug-in archive.');
  }
} finally {
  rmSync(scratch, {recursive: true, force: true});
}
