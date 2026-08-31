import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  let profileRoot: string | undefined;
  try {
    // The folder containing the Extension Manifest package.json
    // Passed to `--extensionDevelopmentPath`
    const extensionDevelopmentPath = path.resolve(__dirname, '../../../');

    // The path to the extension test script
    // Passed to --extensionTestsPath
    const extensionTestsPath = path.resolve(__dirname, './suite/index');
    profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-local-test-'));

    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      extensionTestsEnv: {
        ELECTRON_RUN_AS_NODE: undefined,
      },
      launchArgs: [
        `--user-data-dir=${path.join(profileRoot, 'user-data')}`,
        `--extensions-dir=${path.join(profileRoot, 'extensions')}`,
      ],
    });
  } catch (error) {
    console.error('Failed to run tests', error);
    process.exitCode = 1;
  } finally {
    if (profileRoot) {
      fs.rmSync(profileRoot, { force: true, recursive: true });
    }
  }
}

void main();
