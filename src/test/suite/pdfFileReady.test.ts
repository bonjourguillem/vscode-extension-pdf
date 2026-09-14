import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isPdfFileReady } from '../../pdfFileReady';

suite('PDF build readiness', () => {
  test('waits through missing, empty and partial compiler output', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-ready-'));
    const pdf = path.join(root, 'main.pdf');
    try {
      assert.strictEqual(await isPdfFileReady(pdf), false);
      fs.writeFileSync(pdf, '');
      assert.strictEqual(await isPdfFileReady(pdf), false);
      fs.writeFileSync(pdf, '%PDF-1.7\npartial objects still being written');
      assert.strictEqual(await isPdfFileReady(pdf), false);
      fs.appendFileSync(pdf, '\nstartxref\n0\n%%EOF\n');
      assert.strictEqual(await isPdfFileReady(pdf), true);
      assert.strictEqual(await isPdfFileReady(root), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
