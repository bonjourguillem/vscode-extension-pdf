import * as assert from 'assert';
import { PdfFileChangeCoordinator } from '../../pdfFileChangeCoordinator';

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

suite('PDF file-change coordinator', () => {
  test('coalesces an event burst into one reload', async () => {
    let reloads = 0;
    let closes = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(true),
        reload: (): void => {
          reloads += 1;
        },
        close: (): void => {
          closes += 1;
        },
      },
      5,
    );

    coordinator.notify();
    coordinator.notify();
    coordinator.notify();
    await wait(20);

    assert.strictEqual(reloads, 1);
    assert.strictEqual(closes, 0);
    coordinator.dispose();
  });

  test('reloads a PDF that exists after an atomic replacement', async () => {
    let exists = false;
    let reloads = 0;
    let closes = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(exists),
        reload: (): void => {
          reloads += 1;
        },
        close: (): void => {
          closes += 1;
        },
      },
      10,
    );

    coordinator.notify();
    exists = true;
    coordinator.notify();
    await wait(30);

    assert.strictEqual(reloads, 1);
    assert.strictEqual(closes, 0);
    coordinator.dispose();
  });

  test('closes the preview when the PDF remains deleted', async () => {
    let reloads = 0;
    let closes = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(false),
        reload: (): void => {
          reloads += 1;
        },
        close: (): void => {
          closes += 1;
        },
      },
      5,
    );

    coordinator.notify();
    await wait(20);

    assert.strictEqual(reloads, 0);
    assert.strictEqual(closes, 1);
    coordinator.dispose();
  });

  test('cancels pending work when disposed', async () => {
    let reloads = 0;
    let closes = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(true),
        reload: (): void => {
          reloads += 1;
        },
        close: (): void => {
          closes += 1;
        },
      },
      5,
    );

    coordinator.notify();
    coordinator.dispose();
    await wait(20);

    assert.strictEqual(reloads, 0);
    assert.strictEqual(closes, 0);
  });
});
