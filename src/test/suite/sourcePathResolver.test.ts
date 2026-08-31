import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  decodeSynctexPathCandidates,
  resolveSynctexSourcePath,
  sourceSearchBases,
} from '../../sourcePathResolver';

suite('SyncTeX source-path resolver', () => {
  test('decodes UTF-8 and common CJK filename bytes', () => {
    const utf8Path = 'chapters/café/論理.tex';
    const rawUtf8 = Buffer.from(utf8Path, 'utf8').toString('latin1');
    assert.ok(decodeSynctexPathCandidates(rawUtf8).includes(utf8Path));

    const rawShiftJis = Buffer.from(
      '63686170746572732f93fa967b2e746578',
      'hex',
    ).toString('latin1');
    assert.ok(
      decodeSynctexPathCandidates(rawShiftJis).includes('chapters/日本.tex'),
    );
  });

  test('searches ancestors between a build PDF and workspace root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-local-paths-'));
    try {
      const project = path.join(root, 'book');
      const build = path.join(project, 'build', 'pdf');
      const source = path.join(project, 'chapters', 'logic.tex');
      fs.mkdirSync(build, { recursive: true });
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, 'source');
      const pdfPath = path.join(build, 'main.pdf');
      const realRoot = fs.realpathSync.native(root);
      const realProject = fs.realpathSync.native(project);

      assert.ok(sourceSearchBases(pdfPath, [realRoot]).includes(realProject));
      assert.strictEqual(
        resolveSynctexSourcePath('chapters/logic.tex', pdfPath, [realRoot]),
        fs.realpathSync.native(source),
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('resolves an encoded CJK source below a build directory', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-local-cjk-'));
    try {
      const project = path.join(root, 'book');
      const build = path.join(project, 'build');
      const source = path.join(project, 'chapters', '日本.tex');
      fs.mkdirSync(build, { recursive: true });
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, 'source');
      const rawInput = Buffer.from(
        '63686170746572732f93fa967b2e746578',
        'hex',
      ).toString('latin1');

      assert.strictEqual(
        resolveSynctexSourcePath(rawInput, path.join(build, 'main.pdf'), [
          fs.realpathSync.native(root),
        ]),
        fs.realpathSync.native(source),
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('recovers a uniquely relocated absolute source path', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-local-moved-'));
    try {
      const project = path.join(root, 'book');
      const source = path.join(project, 'chapters', 'logic.tex');
      fs.mkdirSync(path.join(project, 'build'), { recursive: true });
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, 'source');

      assert.strictEqual(
        resolveSynctexSourcePath(
          '/old/location/book/chapters/logic.tex',
          path.join(project, 'build', 'main.pdf'),
          [fs.realpathSync.native(root)],
        ),
        fs.realpathSync.native(source),
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
