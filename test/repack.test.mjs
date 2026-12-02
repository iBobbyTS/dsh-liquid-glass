import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {cleanCompletedRepack, createRepack} from '../lib/repack-host.js';

const id = 'a'.repeat(32);

async function fixture(t) {
  const profile = await mkdtemp(join(tmpdir(), 'dsh-repack-test-'));
  t.after(() => rm(profile, {recursive: true, force: true}));
  const app = join(profile, 'Installed.app');
  const stage = join(profile, '.dsh-liquid-glass-repack');
  const candidate = join(stage, 'Installed.app');
  for (const dir of [app, candidate]) await mkdir(join(dir, 'Contents/Resources'), {recursive: true});
  await writeFile(join(stage, '.ready.json'), JSON.stringify({id, app}));
  await writeFile(join(candidate, 'Contents/Resources/dsh-liquid-glass-repack-id'), id);
  return {app, profile, stage, candidate};
}

test('keeps a pending directory after opening the old App or opening the staged copy directly', async t => {
  const {app, profile, stage, candidate} = await fixture(t);
  await cleanCompletedRepack({app, profile});
  await cleanCompletedRepack({app: candidate, profile});
  assert.ok(await readFile(join(stage, '.ready.json')));
  assert.deepEqual(await createRepack({app, profile}).status(), {phase: 'prepared', app});
});

test('cleans only after the exact replacement is opened from the recorded install path', async t => {
  const {app, profile, stage} = await fixture(t);
  const marker = join(app, 'Contents/Resources/dsh-liquid-glass-repack-id');
  await writeFile(marker, 'b'.repeat(32));
  await cleanCompletedRepack({app, profile});
  assert.ok(await readFile(join(stage, '.ready.json')));
  await writeFile(marker, id + '\n');
  await cleanCompletedRepack({app, profile});
  await assert.rejects(readFile(join(stage, '.ready.json')), {code: 'ENOENT'});
  assert.equal((await readFile(marker, 'utf8')).trim(), id);
  await cleanCompletedRepack({app, profile});
});

test('does not follow a symbolic staging directory when identifying completed work', async t => {
  const {app, profile, stage} = await fixture(t);
  await rm(stage, {recursive: true});
  const other = join(profile, 'other');
  await mkdir(other);
  await symlink(other, stage);
  await writeFile(join(other, '.ready.json'), JSON.stringify({id, app}));
  await writeFile(join(app, 'Contents/Resources/dsh-liquid-glass-repack-id'), id);
  await cleanCompletedRepack({app, profile});
  assert.ok(await readFile(join(other, '.ready.json')));
});
