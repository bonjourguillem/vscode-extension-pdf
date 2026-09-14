import * as assert from 'assert';
import { PdfFileChangeCoordinator } from '../../pdfFileChangeCoordinator';

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

suite('PDF file-change coordinator', () => {
  test('reloads the same preview after a replacement exceeds the debounce interval', async () => {
    let exists = false;
    let missing = 0;
    let reloads = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(exists),
        missing: (): void => {
          missing += 1;
        },
        reload: (): void => {
          reloads += 1;
        },
      },
      5,
    );
    coordinator.notify();
    await wait(20);
    assert.strictEqual(missing, 1);
    assert.strictEqual(reloads, 0);
    exists = true;
    coordinator.notify();
    await wait(20);
    assert.strictEqual(reloads, 1);
    coordinator.dispose();
  });
  test('coalesces an event burst into one reload', async () => {
    let reloads = 0;
    let missingNotifications = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(true),
        reload: (): void => {
          reloads += 1;
        },
        missing: (): void => {
          missingNotifications += 1;
        },
      },
      5,
    );

    coordinator.notify();
    coordinator.notify();
    coordinator.notify();
    await wait(20);

    assert.strictEqual(reloads, 1);
    assert.strictEqual(missingNotifications, 0);
    coordinator.dispose();
  });

  test('reloads a PDF that exists after an atomic replacement', async () => {
    let exists = false;
    let reloads = 0;
    let missingNotifications = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(exists),
        reload: (): void => {
          reloads += 1;
        },
        missing: (): void => {
          missingNotifications += 1;
        },
      },
      10,
    );

    coordinator.notify();
    exists = true;
    coordinator.notify();
    await wait(30);

    assert.strictEqual(reloads, 1);
    assert.strictEqual(missingNotifications, 0);
    coordinator.dispose();
  });

  test('reports a missing PDF without closing the rendered preview', async () => {
    let reloads = 0;
    let missingNotifications = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(false),
        reload: (): void => {
          reloads += 1;
        },
        missing: (): void => {
          missingNotifications += 1;
        },
      },
      5,
    );

    coordinator.notify();
    await wait(20);

    assert.strictEqual(reloads, 0);
    assert.strictEqual(missingNotifications, 1);
    coordinator.dispose();
  });

  test('cancels pending work when disposed', async () => {
    let reloads = 0;
    let missingNotifications = 0;
    const coordinator = new PdfFileChangeCoordinator(
      {
        exists: (): Promise<boolean> => Promise.resolve(true),
        reload: (): void => {
          reloads += 1;
        },
        missing: (): void => {
          missingNotifications += 1;
        },
      },
      5,
    );

    coordinator.notify();
    coordinator.dispose();
    await wait(20);

    assert.strictEqual(reloads, 0);
    assert.strictEqual(missingNotifications, 0);
  });
});
