import * as assert from 'assert';
import {
  parseSynctexOutput,
  ResolvedSynctexLocation,
  selectConsensusLocations,
} from '../../synctex';

suite('SyncTeX output parser', () => {
  test('parses source locations', () => {
    const locations = parseSynctexOutput(`SyncTeX result begin
Output:/tmp/main.pdf
Input:/tmp/chapters/logic.tex
Line:871
Column:-1
Offset:0
Context:
SyncTeX result end
`);

    assert.deepStrictEqual(locations, [
      {
        input: '/tmp/chapters/logic.tex',
        line: 871,
        column: -1,
      },
    ]);
  });

  test('ignores incomplete result blocks', () => {
    assert.deepStrictEqual(
      parseSynctexOutput(`SyncTeX result begin
Input:/tmp/chapters/logic.tex
Column:-1
SyncTeX result end
`),
      [],
    );
  });

  test('preserves multiple candidates inside one result block', () => {
    const locations = parseSynctexOutput(`SyncTeX result begin
Output:/tmp/main.pdf
Input:/tmp/chapters/logic.tex
Line:939
Column:-1
Offset:0
Context:
Output:/tmp/main.pdf
Input:/tmp/chapters/logic.tex
Line:1008
Column:-1
Offset:0
Context:
SyncTeX result end
`);

    assert.deepStrictEqual(locations, [
      {
        input: '/tmp/chapters/logic.tex',
        line: 939,
        column: -1,
      },
      {
        input: '/tmp/chapters/logic.tex',
        line: 1008,
        column: -1,
      },
    ]);
  });

  test('uses neighboring probes to reject an isolated distant line', () => {
    const candidate = (
      filePath: string,
      line: number,
      rank: number,
    ): ResolvedSynctexLocation => ({
      input: filePath,
      filePath,
      line,
      column: -1,
      rank,
    });
    const selected = selectConsensusLocations([
      [candidate('/tmp/main.tex', 10, 0), candidate('/tmp/main.tex', 999, 1)],
      [candidate('/tmp/main.tex', 999, 0), candidate('/tmp/main.tex', 11, 1)],
      [candidate('/tmp/main.tex', 12, 0), candidate('/tmp/main.tex', 999, 1)],
    ]);

    assert.deepStrictEqual(
      selected.map((location) => location.line),
      [10, 11, 12],
    );
  });

  test('preserves a genuine transition between input files', () => {
    const selected = selectConsensusLocations([
      [
        {
          input: '/tmp/one.tex',
          filePath: '/tmp/one.tex',
          line: 8,
          column: -1,
          rank: 0,
        },
      ],
      [
        {
          input: '/tmp/two.tex',
          filePath: '/tmp/two.tex',
          line: 3,
          column: -1,
          rank: 0,
        },
        {
          input: '/tmp/one.tex',
          filePath: '/tmp/one.tex',
          line: 9,
          column: -1,
          rank: 1,
        },
      ],
    ]);

    assert.deepStrictEqual(
      selected.map((location) => location.filePath),
      ['/tmp/one.tex', '/tmp/two.tex'],
    );
  });
});
