import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { verifyRelease } from './release-assets.mjs';

const manifest = JSON.parse(readFileSync(new URL('../latest.json', import.meta.url)));
const tag = 'v' + manifest.version;
const sums = Object.fromEntries(Object.values(manifest).filter(v => v.file).map(v => [v.file, v.sha256]));
const assets = Object.entries(sums).map(([name, sha]) => ({ name, state: 'uploaded', size: 1024, digest: 'sha256:' + sha }));
const release = { tag_name: tag, draft: false, prerelease: false, assets };

test('release must match the stable tag and every published package', () => {
  assert.ok(assets.length > 0);
  verifyRelease(release, tag, sums);
  for (const bad of [{ tag_name: 'v1.0.0-beta' }, { prerelease: true }, { draft: true }, { assets: assets.slice(1) }]) {
    assert.throws(() => verifyRelease({ ...release, ...bad }, tag, sums));
  }
  for (const data of [{ size: 0 }, { state: 'starter' }, { digest: null }, { digest: 'sha256:' + '0'.repeat(64) }]) {
    assert.throws(() => verifyRelease({ ...release, assets: [{...assets[0], ...data}, ...assets.slice(1)] }, tag, sums));
  }
});
