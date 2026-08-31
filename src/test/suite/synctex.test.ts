import * as assert from 'assert';
import { parseSynctexOutput } from '../../synctex';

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
});
