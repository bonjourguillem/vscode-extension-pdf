import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { decodeSynctexPathCandidates } from '../../sourcePathResolver';
import {
  loadSynctexIndex,
  parseSynctexIndex,
  querySynctexIndex,
} from '../../synctexIndex';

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

  test('preserves encoded filename bytes while loading gzip data', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-local-index-'));
    try {
      const unit = 65_781.76;
      const scaled = (value: number): number => Math.round(value * unit);
      const shiftJisPath = Buffer.from(
        '63686170746572732f93fa967b2e746578',
        'hex',
      );
      const content = Buffer.concat([
        Buffer.from('SyncTeX Version:1\nInput:1:'),
        shiftJisPath,
        Buffer.from(`
{1
(1,7:${scaled(40)},${scaled(80)}:${scaled(40)},${scaled(10)},0
x1,7:${scaled(50)},${scaled(80)}
)
}1
`),
      ]);
      const synctexPath = path.join(root, 'main.synctex.gz');
      fs.writeFileSync(synctexPath, zlib.gzipSync(content));

      const [location] = querySynctexIndex(loadSynctexIndex(synctexPath), {
        page: 1,
        x: 50,
        y: 78,
      });
      assert.ok(location);
      assert.ok(
        decodeSynctexPathCandidates(location.input).includes(
          'chapters/日本.tex',
        ),
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
