import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {constants, copyFileSync, cpSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join, relative, resolve} from 'node:path';
import {checkArchive} from './check-archive.mjs';
import {checkStandalone} from './check-standalone.mjs';

function runtimeFiles(dir) {
  return readdirSync(dir, {recursive: true, withFileTypes: true})
    .filter(entry => !entry.isDirectory())
    .map(entry => join(relative(dir, entry.parentPath), entry.name))
    .sort();
}

const root = resolve(import.meta.dirname, '..');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'liquid-glass-check-')));
try {
  const mode = process.argv[2] ?? 'all';
  const node = (args, cwd = root) => execFileSync(process.execPath, args, {cwd, stdio: 'inherit'});
  if (mode === 'all') {
    for (const tsconfig of ['tsconfig.host.json', 'tsconfig.client.json']) {
      node(['node_modules/typescript/bin/tsc', '-p', tsconfig]);
    }
  }
  if (mode !== 'dist') node(['--test', 'test/client.test.mjs', 'test/official-dmg.test.mjs', 'test/repack.test.mjs']);
  if (mode !== 'test') {
    const buildDir = join(scratch, 'build');
    for (const file of ['package.json', 'pnpm-lock.yaml', 'scripts', 'src', 'tsconfig.json', 'tsconfig.client.json']) {
      cpSync(join(root, file), join(buildDir, file), {recursive: true});
    }
    symlinkSync(join(root, 'node_modules'), join(buildDir, 'node_modules'), 'dir');
    node(['scripts/build-runtime.mjs'], buildDir);
    const files = runtimeFiles(join(buildDir, 'lib'));
    assert.deepEqual(runtimeFiles(join(root, 'lib')), files, 'Generated lib/ file list differs');
    for (const file of files) {
      assert.deepEqual(readFileSync(join(root, 'lib', file)), readFileSync(join(buildDir, 'lib', file)), file);
    }
    console.log('All lib/ files match the isolated rebuild.');
    const {archive, manifest} = await checkArchive(root, scratch, [
      ...files.map(file => join('lib', file)),
      ...runtimeFiles(join(root, 'src')).map(file => join('src', file)),
    ]);
    await checkStandalone(scratch, archive, manifest);
    const archiveDir = process.env.DSH_GLASS_CHECKED_ARCHIVE_DIR;
    if (archiveDir) copyFileSync(archive, join(archiveDir, basename(archive)), constants.COPYFILE_EXCL);
  }
} finally {
  rmSync(scratch, {recursive: true, force: true});
}
