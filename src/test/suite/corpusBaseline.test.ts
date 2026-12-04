import * as assert from 'assert';
interface DocumentResult {
  name: string;
  snapshot?: { sourceSha256: string };
  pdfSha256: string;
  synctexSha256?: string;
  samples: number;
  exactSampleIds: string[];
  exactResults: Record<string, string>;
  kinds: Record<string, { exact: number }>;
  errors: number;
}
const helper =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../../../../scripts/compare-corpus-baseline.cjs') as {
    compareCorpusBaseline(
      current: { documents: DocumentResult[] },
      baseline: { documents: DocumentResult[] },
    ): string[];
  };
suite('Whole-PDF regression baseline', () => {
  const baseline: DocumentResult = {
    name: 'fixture',
    snapshot: { sourceSha256: 'source-hash' },
    pdfSha256: 'pdf-hash',
    synctexSha256: 'synctex-hash',
    samples: 2,
    exactSampleIds: ['sample-a'],
    exactResults: { 'sample-a': 'correct-source-span' },
    kinds: { line: { exact: 1 } },
    errors: 0,
  };
  const check = (current: DocumentResult): string[] =>
    helper.compareCorpusBaseline(
      { documents: [current] },
      { documents: [baseline] },
    );
  test('accepts stable verified results', () =>
    assert.deepStrictEqual(check(baseline), []));
  test('rejects changed source spans even when exact counts stay unchanged', () => {
    assert.ok(
      check({
        ...baseline,
        exactResults: { 'sample-a': 'different-source-span' },
      }).some((message) => message.includes('regressed')),
    );
  });
  test('rejects replacing a formerly exact sample with a different exact sample', () => {
    assert.ok(
      check({
        ...baseline,
        exactSampleIds: ['sample-b'],
        exactResults: { 'sample-b': 'correct-source-span' },
      }).some((message) => message.includes('regressed')),
    );
  });
  test('requires matching source, PDF and SyncTeX hashes', () => {
    assert.ok(check({ ...baseline, snapshot: undefined }).length);
    assert.ok(
      check({ ...baseline, snapshot: { sourceSha256: 'changed' } }).length,
    );
    assert.ok(check({ ...baseline, pdfSha256: 'changed' }).length);
    assert.ok(check({ ...baseline, synctexSha256: 'changed' }).length);
    assert.ok(check({ ...baseline, synctexSha256: undefined }).length);
  });
});
