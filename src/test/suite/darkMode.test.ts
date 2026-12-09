/* Test doubles intentionally infer their return types. */
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';

interface DarkModeModule {
  normalizeDarkModeSetting(value: unknown): 'off' | 'on' | 'auto';
  detectHostTheme(): 'light' | 'dark' | 'system';
  PdfPreview: {
    prototype: {
      toggleDarkMode(): void;
      postDarkModeConfig(): void;
      getWebviewContents(): string;
    };
  };
}

function loadPdfPreview(vscode: object): DarkModeModule {
  const exported = {} as DarkModeModule;
  vm.runInNewContext(
    fs.readFileSync(path.resolve(__dirname, '../../pdfPreview.js'), 'utf8'),
    {
      exports: exported,
      require: (name: string) => {
        if (name === 'vscode') {
          return vscode;
        }
        if (name === './disposable') {
          return { Disposable: class {} };
        }
        if (name === 'fs' || name === 'path') {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          return require(name) as unknown;
        }
        return {};
      },
    },
  );
  return exported;
}

const colorThemeKinds = {
  Light: 1,
  Dark: 2,
  HighContrast: 3,
  HighContrastLight: 4,
};

suite('PDF dark mode configuration and webview messaging', () => {
  test('normalizeDarkModeSetting accepts off, on, auto and defaults invalid values to off', () => {
    const mod = loadPdfPreview({});
    assert.strictEqual(mod.normalizeDarkModeSetting('off'), 'off');
    assert.strictEqual(mod.normalizeDarkModeSetting('on'), 'on');
    assert.strictEqual(mod.normalizeDarkModeSetting('auto'), 'auto');
    assert.strictEqual(mod.normalizeDarkModeSetting(undefined), 'off');
    assert.strictEqual(mod.normalizeDarkModeSetting('dark'), 'off');
    assert.strictEqual(mod.normalizeDarkModeSetting(true), 'off');
  });

  test('detectHostTheme maps VS Code color theme kinds and falls back to system', () => {
    for (const [kind, expected] of [
      [colorThemeKinds.Light, 'light'],
      [colorThemeKinds.Dark, 'dark'],
      [colorThemeKinds.HighContrast, 'dark'],
      [colorThemeKinds.HighContrastLight, 'light'],
    ] as const) {
      const mod = loadPdfPreview({
        ColorThemeKind: colorThemeKinds,
        window: { activeColorTheme: { kind } },
      });
      assert.strictEqual(mod.detectHostTheme(), expected);
    }

    const noThemeApi = loadPdfPreview({ window: {} });
    assert.strictEqual(noThemeApi.detectHostTheme(), 'system');
  });

  test('getWebviewContents embeds color-scheme metadata, dark mode config, and toolbar toggle', () => {
    const extensionRoot = path.resolve(__dirname, '../../../..');
    const defaults: Record<string, unknown> = {
      'default.cursor': 'select',
      'default.scale': 'auto',
      'default.sidebar': false,
      'default.scrollMode': 'vertical',
      'default.spreadMode': 'none',
      'default.darkMode': 'auto',
    };
    const uri = (value: string) => ({
      path: value,
      fsPath: value,
      toString: () => value,
    });
    const mod = loadPdfPreview({
      ColorThemeKind: colorThemeKinds,
      Uri: { file: uri },
      window: { activeColorTheme: { kind: colorThemeKinds.Dark } },
      workspace: {
        getConfiguration: () => ({
          get: (key: string, fallback?: unknown) => defaults[key] ?? fallback,
        }),
      },
    });
    const html = mod.PdfPreview.prototype.getWebviewContents.call({
      extensionRoot: uri(extensionRoot),
      resource: uri('/workspace/sample.pdf'),
      webviewEditor: {
        webview: {
          cspSource: 'https://example.invalid',
          asWebviewUri: (value: { toString(): string }) => value,
        },
      },
    });

    assert.match(html, /<meta name="color-scheme" content="light dark">/u);
    assert.match(html, /id="darkModeToggle"/u);
    const configMatch = /data-config="([^"]+)"/u.exec(html);
    assert.ok(configMatch, 'Expected serialized pdf-preview-config attribute');
    const parsed = JSON.parse(configMatch[1].replace(/&quot;/gu, '"')) as {
      vscodeTheme: string;
      defaults: { darkMode: string };
    };
    assert.strictEqual(parsed.vscodeTheme, 'dark');
    assert.strictEqual(parsed.defaults.darkMode, 'auto');
  });

  test('toggleDarkMode and postDarkModeConfig message active panels and skip disposed panels', () => {
    const messages: unknown[] = [];
    const mod = loadPdfPreview({
      ColorThemeKind: colorThemeKinds,
      window: { activeColorTheme: { kind: colorThemeKinds.Dark } },
      workspace: {
        getConfiguration: () => ({
          get: (key: string) => (key === 'default.darkMode' ? 'auto' : 'off'),
        }),
      },
    });
    const preview = {
      _previewState: 'Active',
      webviewEditor: {
        webview: { postMessage: (message: unknown) => messages.push(message) },
      },
    };

    mod.PdfPreview.prototype.toggleDarkMode.call(preview);
    mod.PdfPreview.prototype.postDarkModeConfig.call(preview);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(messages)), [
      { type: 'toggle-dark-mode' },
      {
        type: 'dark-mode-config',
        defaultMode: 'auto',
        vscodeTheme: 'dark',
      },
    ]);

    preview._previewState = 'Disposed';
    mod.PdfPreview.prototype.toggleDarkMode.call(preview);
    mod.PdfPreview.prototype.postDarkModeConfig.call(preview);
    assert.strictEqual(messages.length, 2);
  });
});
