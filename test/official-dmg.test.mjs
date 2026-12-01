import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {downloadOfficialDmg, probeOfficialDmg} from '../scripts/official-dmg.mjs';

const officialUrl = 'https://download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg';
const etag = '"379317bbde2188b7135f5d7ff2926b46"';
const version = '0.2.2-rc.5';
const fixture = Buffer.from('example disk image');

function dmgHeaders(overrides = {}) {
  return {
    'Content-Disposition': `attachment; filename="deepseek-harness-${version}-mac-arm64.dmg"`,
    'Content-Type': 'application/x-apple-diskimage',
    'Content-Length': String(fixture.length),
    ETag: etag,
    ...overrides,
  };
}

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'official-dmg-test-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

test('probes the exact official URL with a bounded, nonredirecting HEAD', async () => {
  const result = await probeOfficialDmg(async (url, options) => {
    assert.equal(url, officialUrl);
    assert.equal(options.method, 'HEAD');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['accept-encoding'], 'identity');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(null, {headers: dmgHeaders()});
  });
  assert.deepEqual(result, {
    version, etag, size: fixture.length,
    fingerprint: createHash('sha256').update(JSON.stringify([version, etag, fixture.length])).digest('hex'),
  });
});

test('recognizes future dot-delimited prereleases and tracks replacement DMGs at the same version', async () => {
  const probe = overrides => probeOfficialDmg(async () => new Response(null, {headers: dmgHeaders(overrides)}));
  const alternate = await probe({
    'Content-Disposition': 'attachment; filename=deepseek-harness-0.2.3-alpha.3+arm64-mac-arm64.DMG',
  });
  assert.equal(alternate.version, '0.2.3-alpha.3+arm64');
  const old = await probe();
  const current = await probe({ETag: '"new-opaque-tag"'});
  assert.equal(old.version, current.version);
  assert.notEqual(old.fingerprint, current.fingerprint);
});

test('rejects errors, unexpected content, and incomplete or ambiguous metadata', async () => {
  const probe = (overrides, status = 200) => probeOfficialDmg(async () => new Response(null, {
    status, headers: dmgHeaders(overrides),
  }));
  await assert.rejects(probe({}, 404), /HTTP 404/);
  await assert.rejects(probe({'Content-Type': 'text/html'}), /disk image/);
  await assert.rejects(probe({'Content-Encoding': 'gzip'}), /unencoded/);
  await assert.rejects(probe({'Content-Disposition': 'attachment; filename="../deepseek-harness-0.2.2-rc.5-mac-arm64.dmg"'}), /DMG filename/);
  await assert.rejects(probe({ETag: `W/${etag}`}), /strong ETag/);
  await assert.rejects(probe({ETag: `${etag}, "other"`}), /strong ETag/);
  await assert.rejects(probe({'Content-Length': '0'}), /Content-Length/);
  await assert.rejects(probe({'Content-Length': '2147483649'}), /Content-Length/);
});

test('downloads a fixed identity, hashes the full body, and atomically places the file', async t => {
  const dir = await scratch(t);
  const dest = join(dir, 'official.dmg');
  const expected = await probeOfficialDmg(async () => new Response(null, {headers: dmgHeaders()}));
  const result = await downloadOfficialDmg(dest, expected, async (url, options) => {
    assert.equal(url, officialUrl);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['if-match'], etag);
    return new Response(fixture, {headers: dmgHeaders()});
  });
  assert.deepEqual(result, {...expected, sha256: createHash('sha256').update(fixture).digest('hex')});
  assert.deepEqual(await readFile(dest), fixture);
  assert.deepEqual(await readdir(dir), ['official.dmg']);
});

test('discards changed, truncated, or oversized DMGs', async t => {
  const dir = await scratch(t);
  const dest = join(dir, 'official.dmg');
  const expected = {version, etag, size: fixture.length};
  const download = (body, headers) => downloadOfficialDmg(dest, expected, async () => new Response(body, {headers}));

  await assert.rejects(download(fixture, dmgHeaders({ETag: '"changed"'})), /changed between probe and download/);
  await assert.rejects(download(fixture.subarray(1), dmgHeaders()), /did not reach its advertised size/);
  await assert.rejects(download(Buffer.concat([fixture, fixture]), dmgHeaders()), /exceeded its advertised size/);
  assert.deepEqual(await readdir(dir), []);
});

test('preserves an existing destination', async t => {
  const dir = await scratch(t);
  const dest = join(dir, 'official.dmg');
  await writeFile(dest, 'already installed');
  await assert.rejects(downloadOfficialDmg(dest, {version, etag, size: fixture.length}, async () => (
    new Response(fixture, {headers: dmgHeaders()})
  )), {code: 'EEXIST'});
  assert.equal(await readFile(dest, 'utf8'), 'already installed');
  assert.deepEqual(await readdir(dir), ['official.dmg']);
});
