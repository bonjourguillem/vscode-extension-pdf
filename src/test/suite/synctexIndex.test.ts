import * as assert from 'assert';
import { parseSynctexIndex, querySynctexIndex } from '../../synctexIndex';

suite('built-in SyncTeX index', () => {
  test('selects nearby leaf content and ignores misleading rule nodes', () => {
    const unit = 65_781.76;
    const scaled = (value: number): number => Math.round(value * unit);
    const index = parseSynctexIndex(`SyncTeX Version:1
Input:1:/workspace/main.tex
X Offset:0
Y Offset:0
{1
[1,10:${scaled(90)},${scaled(200)}:${scaled(40)},${scaled(10)},0
(1,10:${scaled(90)},${scaled(200)}:${scaled(40)},${scaled(10)},0
r1,999:${scaled(100)},${scaled(200)}:${scaled(20)}
x1,10:${scaled(100)},${scaled(200)}
)
]
}1
`);

    assert.deepStrictEqual(
      querySynctexIndex(index, { page: 1, x: 100, y: 198 })[0],
      {
        input: '/workspace/main.tex',
        line: 10,
        column: -1,
      },
    );
  });

  test('returns geometrically ranked unique source lines', () => {
    const unit = 65_781.76;
    const scaled = (value: number): number => Math.round(value * unit);
    const index = parseSynctexIndex(`SyncTeX Version:1
Input:1:/workspace/main.tex
{1
(1,20:${scaled(50)},${scaled(100)}:${scaled(100)},${scaled(10)},0
x1,20:${scaled(60)},${scaled(100)}
x1,20:${scaled(62)},${scaled(100)}
x1,21:${scaled(140)},${scaled(100)}
)
}1
`);

    assert.deepStrictEqual(
      querySynctexIndex(index, { page: 1, x: 61, y: 98 }).map(
        (location) => location.line,
      ),
      [20, 21],
    );
  });
});
