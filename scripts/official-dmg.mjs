import {createHash} from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {link, mkdtemp, rm} from 'node:fs/promises';
import {dirname, isAbsolute, join} from 'node:path';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const officialUrl = 'https://download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg';
const maxDmgSize = 2 * 1024 ** 3;
const versionPattern = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function fileIdentity(version, etag, sizeValue) {
  if (!version || version.length > 128 || !versionPattern.test(version)) {
    throw new Error('Expected a valid version in the official arm64 DMG filename');
  }
  if (!etag || etag.length > 256 || !/^"[\x21\x23-\x7e]+"$/.test(etag)) {
    throw new Error('Expected a strong ETag for the official DMG');
  }
  const size = Number(sizeValue);
  if (!/^[1-9]\d*$/.test(sizeValue) || !Number.isSafeInteger(size) || size > maxDmgSize) {
    throw new Error('Expected a valid Content-Length for the official DMG');
  }
  const fingerprint = createHash('sha256').update(JSON.stringify([version, etag, size])).digest('hex');
  return {version, etag, size, fingerprint};
}

function officialMetadata(response) {
  if (response.status !== 200) {
    throw new Error(`The official DMG endpoint returned HTTP ${response.status}`);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const filename = /^attachment\s*;\s*filename\s*=\s*(?:"([^"\r\n]+)"|([^\s;,]+))\s*$/i.exec(disposition);
  const release = /^deepseek-harness-(.+)-mac-arm64\.dmg$/i.exec(filename?.[1] ?? filename?.[2] ?? '');
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const encoding = response.headers.get('content-encoding');
  if (!['application/x-apple-diskimage', 'application/octet-stream'].includes(type) ||
      (encoding !== null && encoding.toLowerCase() !== 'identity')) {
    throw new Error('Expected an unencoded disk image from the official DMG endpoint');
  }
  return fileIdentity(release?.[1], response.headers.get('etag'), response.headers.get('content-length'));
}

export async function probeOfficialDmg(fetchImpl = fetch) {
  const response = await fetchImpl(officialUrl, {
    method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: {'accept-encoding': 'identity'},
  });
  return officialMetadata(response);
}

export async function downloadOfficialDmg(destination, expected, fetchImpl = fetch) {
  if (!destination || !isAbsolute(destination)) throw new Error('Provide an absolute destination for the official DMG');
  const identity = fileIdentity(expected.version, expected.etag, expected.size);
  const signal = AbortSignal.timeout(600_000);
  const response = await fetchImpl(officialUrl, {
    redirect: 'error', signal, headers: {'accept-encoding': 'identity', 'if-match': identity.etag},
  });

  let pending;
  try {
    const actual = officialMetadata(response);
    if (actual.fingerprint !== identity.fingerprint) {
      throw new Error('The official DMG changed between probe and download');
    }
    if (!response.body) throw new Error('The official DMG response has no body');

    pending = await mkdtemp(join(dirname(destination), '.official-dmg-'));
    const partial = join(pending, 'installer.dmg');
    const hash = createHash('sha256');
    let bytes = 0;
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > actual.size) {
          callback(new Error('The official DMG exceeded its advertised size'));
          return;
        }
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(partial, {flags: 'wx'}), {signal});
    if (bytes !== actual.size) throw new Error('The official DMG did not reach its advertised size');

    const sha256 = hash.digest('hex');
    // Publish the completed file atomically without replacing an existing destination.
    await link(partial, destination);
    return {...actual, sha256};
  } finally {
    if (response.body && !response.body.locked) await response.body.cancel().catch(() => {});
    if (pending) await rm(pending, {recursive: true, force: true});
  }
}

if (import.meta.main) {
  const [command, destination, extra] = process.argv.slice(2);
  let result;
  if (command === 'probe' && destination === undefined) {
    result = await probeOfficialDmg();
  } else if (command === 'download' && destination && extra === undefined) {
    result = await downloadOfficialDmg(destination, {
      version: process.env.UPSTREAM_VERSION,
      etag: process.env.UPSTREAM_ETAG,
      size: process.env.UPSTREAM_SIZE,
    });
  } else {
    throw new Error('Usage: node scripts/official-dmg.mjs probe | download <absolute-dest>');
  }
  console.log(JSON.stringify(result));
}
