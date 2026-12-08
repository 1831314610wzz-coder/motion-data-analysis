import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { analyzeTrial } from '../analysis-engine.mjs';
import { migrateTrialArchive, ensureProcessingBaseline } from '../workspace-model.mjs';

const root = new URL('../', import.meta.url);
async function archives(directory) {
  try {
    const folder = new URL(`${directory}/`, root);
    return (await readdir(folder)).filter(name => name.endsWith('.json')).sort()
      .map(name => new URL(name, folder));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
// These digests check archive/row integrity only. They are NOT source-file fingerprints.
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function assertNoInventedSourceIdentity(before, after) {
  assert.deepEqual(after.sourceFingerprint, before.sourceFingerprint ?? null);
  if (!before.sourceFingerprint) assert.equal(after.sourceFingerprint, null);
}

test('optional local trial archive: parse, migrate and analyze all rows without mutation', async t => {
  const files = await archives('trial_archives');
  if (!files.length) return t.skip('No local trial archives');
  const sizes = await Promise.all(files.map(async file => ({ file, size: (await stat(file)).size })));
  const { file, size } = sizes.sort((a, b) => b.size - a.size)[0];
  const bytes = await readFile(file);
  const archiveDigest = digest(bytes);
  const payload = JSON.parse(bytes.toString('utf8'));
  const original = payload.trial ?? payload;
  assert.ok(original.rows.length > 0);
  const rowsDigest = digest(JSON.stringify(original.rows));
  original.rows.forEach(Object.freeze);
  Object.freeze(original.rows);
  const trial = migrateTrialArchive(payload);
  assert.equal(trial.rows, original.rows);
  assert.deepEqual(trial.mapping, original.mapping);
  assert.deepEqual(trial.sourceSettings, original.sourceSettings);
  assertNoInventedSourceIdentity(original, trial);
  ensureProcessingBaseline(trial);
  const metrics = analyzeTrial(trial);
  assert.equal(metrics.summary.samples, original.rows.length);
  assert.equal(metrics.originalIndices.length, original.rows.length);
  assert.equal(metrics.originalIndices.at(-1), original.rows.length - 1);
  assert.equal(metrics.time.length, original.rows.length);
  assert.ok(Number.isFinite(metrics.duration) && metrics.duration > 0);
  assert.ok(Number.isFinite(metrics.summary.leftPath));
  assert.ok(Number.isFinite(metrics.summary.rightPath));
  const factor = trial.sourceSettings?.unit === 'cm' ? 10 : trial.sourceSettings?.unit === 'm' ? 1000 : 1;
  const sourceX = original.rows[0][trial.mapping.leftFootX];
  if (typeof sourceX === 'number' && Number.isFinite(sourceX)) assert.equal(metrics.left.x[0], sourceX * factor);
  assert.equal(digest(JSON.stringify(original.rows)), rowsDigest);
  assert.equal(digest(await readFile(file)), archiveDigest);
  assertNoInventedSourceIdentity(original, trial);
  t.diagnostic(`${size} archive bytes; ${original.rows.length} rows; source identity remains ${trial.sourceFingerprint ? 'as supplied, not verified by this test' : 'unknown'}`);
});

test('optional legacy comparison archives retain reference-only shape and unknown source identity', async t => {
  const files = await archives('comparison_archives');
  if (!files.length) return t.skip('No local comparison archives');
  let legacyCount = 0;
  for (const file of files) {
    const bytes = await readFile(file);
    const payload = JSON.parse(bytes.toString('utf8'));
    if (!payload.trials?.baseline || !payload.trials?.condition) continue;
    legacyCount++;
    const before = structuredClone(payload);
    for (const side of ['baseline', 'condition']) {
      const record = payload.trials[side];
      assert.equal(typeof record.source, 'string');
      assert.ok(record.source.length > 0);
      assert.ok(record.mapping && Object.keys(record.mapping).length > 0);
      assert.ok(record.rowCount > 0);
      assert.ok(payload.summaries?.[side]);
      assert.ok(Number.isFinite(payload.summaries[side].duration));
      // Legacy comparisons cannot become numeric trials until the source is parsed.
      if (!Array.isArray(record.rows)) assert.throws(() => migrateTrialArchive(record));
      const fingerprint = record.sourceFingerprint;
      if (fingerprint?.status === 'complete') {
        assert.equal(typeof fingerprint.sha256, 'string');
        assert.match(fingerprint.sha256, /^[a-f0-9]{64}$/i);
      }
      // File-name/summary agreement and archive digests do not confirm source identity.
      if (!fingerprint) assert.equal(record.sourceFingerprint, undefined);
    }
    assert.ok(payload.settings?.currentPlatformSettings);
    const series = payload.normalizedSeries;
    assert.ok(Array.isArray(series?.timePercent));
    for (const key of ['baselineFootHeight', 'conditionFootHeight', 'baselineFootPitch', 'conditionFootPitch']) {
      assert.equal(series[key].length, series.timePercent.length);
    }
    assert.deepEqual(payload, before);
    assert.equal(digest(await readFile(file)), digest(bytes));
  }
  if (!legacyCount) return t.skip('No legacy comparison archives');
  t.diagnostic(`${legacyCount} legacy comparison archives; no source-file identity inferred`);
});
