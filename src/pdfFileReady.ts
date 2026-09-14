import * as fs from 'fs';

/** Do not replace a working viewer with a compiler's truncated/in-progress file.
 * A PDF header and completed trailer are necessary, and the path must still name
 * the same file after reading them. PDF.js performs the full validation on load.
 */
export async function isPdfFileReady(filePath: string): Promise<boolean> {
  let file: fs.promises.FileHandle | undefined;
  try {
    file = await fs.promises.open(filePath, 'r');
    const before = await file.stat();
    if (!before.isFile() || before.size < 12) {
      return false;
    }
    const header = Buffer.alloc(Math.min(1024, before.size));
    const tail = Buffer.alloc(Math.min(2048, before.size));
    await Promise.all([
      file.read(header, 0, header.length, 0),
      file.read(tail, 0, tail.length, before.size - tail.length),
    ]);
    const after = await fs.promises.stat(filePath);
    return (
      before.ino === after.ino &&
      before.size === after.size &&
      before.mtimeMs === after.mtimeMs &&
      header.includes(Buffer.from('%PDF-')) &&
      tail.includes(Buffer.from('%%EOF'))
    );
  } catch {
    return false;
  } finally {
    await file?.close();
  }
}
