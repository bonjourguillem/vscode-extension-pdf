/* Test doubles intentionally infer their return types. */
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import type * as vscode from 'vscode';

type BuildModule = typeof import('../../latexBuild');

suite('LaTeX build preview restoration', () => {
  function harness() {
    const callbacks = new Map<string, (event: unknown) => void>();
    const revealed: string[] = [];
    const commands: string[] = [];
    const workspacePath = '/workspace/Algorithms';
    const fileUri = (fsPath: string) => ({
      scheme: 'file',
      fsPath,
      toString: () => `file://${fsPath}`,
    });
    const folder = { name: 'Algorithms', uri: fileUri(workspacePath) };
    const available: vscode.Task[] = [];
    const executed: vscode.Task[] = [];
    const running: { task: vscode.Task }[] = [];
    const control = {
      outputs: {} as Record<string, string>,
      saved: true,
      saveCalls: 0,
      pickCalls: 0,
      saveBeforeRun: 'always',
      settingsUpdates: 0,
    };
    const window = {
      showInformationMessage: () => Promise.resolve(undefined),
      showQuickPick: (items: { label: string; task: vscode.Task }[]) => {
        control.pickCalls++;
        return Promise.resolve(items[0]);
      },
      activeTextEditor: {
        document: { uri: fileUri(`${workspacePath}/Lecture01/lecture01.tex`) },
      } as { document: { uri: ReturnType<typeof fileUri> } } | undefined,
    };
    class ProcessExecution {
      constructor(
        public process: string,
        public args: string[],
        public options: { cwd?: string } = {},
      ) {}
    }
    const open = new Set<string>();
    const api = {
      ProcessExecution,
      ConfigurationTarget: { Workspace: 2 },
      Uri: { file: fileUri },
      workspace: {
        workspaceFolders: [folder],
        getConfiguration: () => ({
          get: (name: string) =>
            name === 'taskOutputs' ? control.outputs : control.saveBeforeRun,
          update: (name: string, value: string, target: number) => {
            assert.strictEqual(name, 'saveBeforeRun');
            assert.strictEqual(target, 2);
            control.saveBeforeRun = value;
            control.settingsUpdates++;
            return Promise.resolve();
          },
        }),
        saveAll: () => {
          control.saveCalls++;
          return Promise.resolve(control.saved);
        },
      },
      window,
      tasks: {
        fetchTasks: () => Promise.resolve(available),
        taskExecutions: running,
        executeTask: (task: vscode.Task) => {
          executed.push(task);
          return Promise.resolve({ task });
        },
        ...Object.fromEntries(
          [
            'onDidStartTask',
            'onDidStartTaskProcess',
            'onDidEndTaskProcess',
            'onDidEndTask',
          ].map((name) => [
            name,
            (callback: (event: unknown) => void) => {
              callbacks.set(name, callback);
              return { dispose() {} };
            },
          ]),
        ),
      },
      commands: { executeCommand: (name: string) => commands.push(name) },
    };
    const exported = {} as BuildModule;
    vm.runInNewContext(
      fs.readFileSync(path.resolve(__dirname, '../../latexBuild.js'), 'utf8'),
      {
        exports: exported,
        require: (name: string) => {
          if (name === 'vscode') {
            return api;
          }
          if (name === 'path') {
            return path;
          }
          throw new Error(`Unexpected module: ${name}`);
        },
      },
    );
    exported.registerLatexBuildTerminalHandling(
      { subscriptions: [] } as unknown as vscode.ExtensionContext,
      {
        hasOpenPreview: (uri) => open.has(uri.fsPath),
        revealPreview: (uri) => revealed.push(uri.fsPath),
      },
    );
    const task = (
      args: string[],
      cwd = '${workspaceFolder}',
      process = '/Library/TeX/texbin/latexmk',
      name = 'LaTeX: Build current document',
    ) =>
      ({
        name,
        scope: folder,
        execution: new ProcessExecution(process, args, { cwd }),
      }) as unknown as vscode.Task;
    const infer = (
      value: vscode.Task,
      sourceFile = window.activeTextEditor?.document.uri,
    ) =>
      exported.inferLatexOutputPdf(value, sourceFile as vscode.Uri | undefined)
        ?.fsPath;
    return {
      available,
      executed,
      running,
      control,
      recompile: () =>
        exported.recompilePdf(
          fileUri(`${workspacePath}/main.pdf`) as vscode.Uri,
        ),
      build: (source: string, dependencies: Record<string, string[]> = {}) =>
        exported.buildLatexSource(
          fileUri(`${workspacePath}/${source}`) as vscode.Uri,
          (pdf, sourcePath) =>
            Promise.resolve(
              (dependencies[pdf.fsPath] ?? []).includes(sourcePath),
            ),
        ),
      commands,
      revealed,
      open,
      window,
      fileUri,
      task,
      infer,
      emit: (
        name: string,
        execution: { task: vscode.Task },
        exitCode?: number,
      ) => {
        callbacks.get(name)?.({ execution, exitCode });
      },
    };
  }

  test('mapped wrapper tasks recompile the final PDF and restore its preview', async () => {
    const h = harness();
    const main = h.task(
      ['build.sh', 'notes'],
      '${workspaceFolder}',
      '/bin/bash',
      'Build notes',
    );
    const other = h.task(
      ['build.sh', 'other'],
      '${workspaceFolder}',
      '/bin/bash',
      'Build other',
    );
    h.control.outputs = {
      'Build notes': 'main.pdf',
      'Build other': 'other.pdf',
    };
    h.available.push(other, main);
    await h.recompile();
    assert.strictEqual(h.executed[0], main);
    h.running.push({ task: main });
    await h.recompile();
    assert.strictEqual(h.executed.length, 1);
    const execution = { task: main };
    h.open.add('/workspace/Algorithms/main.pdf');
    h.emit('onDidStartTask', execution);
    h.emit('onDidEndTaskProcess', execution, 0);
    assert.deepStrictEqual(h.revealed, ['/workspace/Algorithms/main.pdf']);
  });

  test('explicit outputs override inference and support shell tasks', () => {
    const h = harness();
    const task = h.task(['main.tex']);
    h.control.outputs[task.name] = '${workspaceFolder}/published/main.pdf';
    assert.strictEqual(
      h.infer(task),
      '/workspace/Algorithms/published/main.pdf',
    );
    task.execution = undefined;
    assert.strictEqual(
      h.infer(task),
      '/workspace/Algorithms/published/main.pdf',
    );
    h.control.outputs[task.name] = '/absolute/main.pdf';
    assert.strictEqual(h.infer(task), '/absolute/main.pdf');
  });

  test('invalid explicit outputs never fall back to a different inferred PDF', () => {
    const h = harness();
    const task = h.task(['main.tex']);
    for (const output of ['', '${file}', '${input:pdf}', 'main.tex']) {
      h.control.outputs[task.name] = output;
      assert.strictEqual(h.infer(task), undefined);
    }
  });

  test('recognizes the compiled-source builder and its explicit output', () => {
    const h = harness();
    const task = h.task(
      [
        '/extension/scripts/source-tracking/build.cjs',
        '--root',
        '${workspaceFolder}',
        '--entry',
        'main.tex',
        '--output',
        '${workspaceFolder}/main.tracked.pdf',
      ],
      '${workspaceFolder}',
      'node',
    );
    assert.strictEqual(h.infer(task), '/workspace/Algorithms/main.tracked.pdf');
  });

  test('Recompile targets the displayed PDF even when the active source is another document', async () => {
    const h = harness();
    const main = h.task(['${workspaceFolder}/main.tex']);
    h.available.push(
      h.task(['${file}'], '${fileDirname}'),
      main,
      h.task(['${workspaceFolder}/other.tex']),
    );
    await h.recompile();
    assert.strictEqual(h.executed[0], main);
    assert.strictEqual(h.control.saveCalls, 0);
    assert.strictEqual(h.control.saveBeforeRun, 'never');
  });

  test('Recompile rejects an unresolved current-file task rather than compiling the active PDF', async () => {
    const h = harness();
    h.available.push(h.task(['${file}'], '${fileDirname}'));
    await assert.rejects(h.recompile(), /No LaTeX build task targets this PDF/);
    assert.strictEqual(h.executed.length, 0);
  });

  test('Recompile prefers the default matching task and asks for ambiguous alternatives', async () => {
    const h = harness();
    const first = h.task(['${workspaceFolder}/main.tex']);
    const defaultTask = h.task(['-pdf', '${workspaceFolder}/main.tex']);
    defaultTask.group = { isDefault: true } as vscode.TaskGroup;
    h.available.push(first, defaultTask);
    await h.recompile();
    assert.strictEqual(h.executed[0], defaultTask);
    assert.strictEqual(h.control.pickCalls, 0);
    defaultTask.group = undefined;
    await h.recompile();
    assert.strictEqual(h.control.pickCalls, 1);
  });

  test('Recompile avoids duplicate builds and never saves editor changes', async () => {
    const h = harness();
    const main = h.task(['${workspaceFolder}/main.tex']);
    h.available.push(main);
    h.running.push({ task: main });
    await h.recompile();
    assert.strictEqual(h.executed.length, 0);
    assert.strictEqual(h.control.saveCalls, 0);
    h.running.length = 0;
    h.control.saved = false;
    await h.recompile();
    assert.strictEqual(h.executed.length, 1);
    assert.strictEqual(h.control.saveCalls, 0);
    assert.strictEqual(h.control.saveBeforeRun, 'never');
    await h.recompile();
    assert.strictEqual(h.control.settingsUpdates, 1);
  });

  test('Build runs the task compiling the active source file', async () => {
    const h = harness();
    const notes = h.task(['${workspaceFolder}/main.tex']);
    notes.group = { isDefault: true } as vscode.TaskGroup;
    const homework = h.task(['${workspaceFolder}/HW1/solution.tex']);
    h.available.push(notes, homework);
    assert.strictEqual(await h.build('HW1/solution.tex'), true);
    assert.deepStrictEqual(h.executed, [homework]);
  });

  test('Build runs the task whose PDF includes the active source file', async () => {
    const h = harness();
    const notes = h.task(['${workspaceFolder}/main.tex']);
    const homework = h.task(['${workspaceFolder}/HW1/solution.tex']);
    h.available.push(notes, homework);
    const lecture = '/workspace/Algorithms/Lecture01/lecture01.tex';
    const style = '/workspace/Algorithms/style.sty';
    const dependencies = {
      '/workspace/Algorithms/main.pdf': [lecture, style],
      '/workspace/Algorithms/solution.pdf': [style],
    };
    assert.strictEqual(
      await h.build('Lecture01/lecture01.tex', dependencies),
      true,
    );
    assert.deepStrictEqual(h.executed, [notes]);
    // A shared style belongs to several PDFs: prefer the default task.
    notes.group = { isDefault: true } as vscode.TaskGroup;
    assert.strictEqual(await h.build('style.sty', dependencies), true);
    assert.deepStrictEqual(h.executed, [notes, notes]);
    assert.strictEqual(h.control.pickCalls, 0);
  });

  test('Build compiles the active file with a current-file task', async () => {
    const h = harness();
    const current = h.task(['${file}'], '${fileDirname}');
    h.available.push(current);
    assert.strictEqual(await h.build('notes/draft.tex'), true);
    assert.deepStrictEqual(h.executed, [current]);
  });

  test('Build reports a source no task compiles', async () => {
    const h = harness();
    h.available.push(h.task(['${workspaceFolder}/main.tex']));
    assert.strictEqual(await h.build('scratch.tex'), false);
    assert.strictEqual(h.executed.length, 0);
  });

  test('resolves this workspace main and current-document task variables', () => {
    const h = harness();
    assert.strictEqual(
      h.infer(h.task(['-pdf', '${workspaceFolder}/main.tex'])),
      '/workspace/Algorithms/main.pdf',
    );
    assert.strictEqual(
      h.infer(
        h.task(['-pdf', '-outdir=${fileDirname}', '${file}'], '${fileDirname}'),
      ),
      '/workspace/Algorithms/Lecture01/lecture01.pdf',
    );
  });

  test('resolves output directories, quoted input paths, and dotted job names', () => {
    const h = harness();
    assert.strictEqual(
      h.infer(h.task(['-outdir', 'build', '-jobname=lecture.v2', '"${file}"'])),
      '/workspace/Algorithms/build/lecture.v2.pdf',
    );
    assert.strictEqual(
      h.infer(h.task(['-cd', '-outdir=build', '${file}'])),
      '/workspace/Algorithms/Lecture01/build/lecture01.pdf',
    );
  });

  test('recognizes compiler tasks independent of arbitrary task labels', () => {
    const h = harness();
    assert.strictEqual(
      h.infer(
        h.task(['main.tex'], '${workspaceFolder}', 'pdflatex', 'Compile notes'),
      ),
      '/workspace/Algorithms/main.pdf',
    );
    assert.strictEqual(
      h.infer(h.task(['main.tex'], '${workspaceFolder}', 'python')),
      undefined,
    );
  });

  test('declines unresolved source/cwd variables instead of manufacturing a PDF path', () => {
    const h = harness();
    h.window.activeTextEditor = undefined;
    assert.strictEqual(
      h.infer(h.task(['${file}'], '${fileDirname}')),
      undefined,
    );
    assert.strictEqual(
      h.infer(h.task(['main.tex'], '${input:directory}')),
      undefined,
    );
    assert.strictEqual(
      h.infer(h.task(['-jobname=${input:name}', 'main.tex'])),
      undefined,
    );
  });

  test('captures source before terminal focus and reveals the same open PDF on success', () => {
    const h = harness();
    const pdf = '/workspace/Algorithms/Lecture01/lecture01.pdf';
    h.open.add(pdf);
    const execution = {
      task: h.task(['-outdir=${fileDirname}', '${file}'], '${fileDirname}'),
    };
    h.emit('onDidStartTask', execution);
    h.window.activeTextEditor = undefined;
    h.emit('onDidStartTaskProcess', execution);
    h.emit('onDidEndTaskProcess', execution, 0);
    assert.deepStrictEqual(h.revealed, [pdf]);
    assert.deepStrictEqual(h.commands, ['workbench.action.closePanel']);
  });

  test('does not reopen a preview the user closed during compilation', () => {
    const h = harness();
    h.open.add('/workspace/Algorithms/main.pdf');
    const execution = { task: h.task(['main.tex']) };
    h.emit('onDidStartTask', execution);
    h.emit('onDidStartTaskProcess', execution);
    h.open.clear();
    h.emit('onDidEndTaskProcess', execution, 0);
    assert.deepStrictEqual(h.revealed, []);
    assert.deepStrictEqual(h.commands, []);
  });

  test('keeps failed builds visible and ignores PDFs not open when compilation starts', () => {
    const h = harness();
    const pdf = '/workspace/Algorithms/main.pdf';
    h.open.add(pdf);
    const failed = { task: h.task(['main.tex']) };
    h.emit('onDidStartTask', failed);
    h.emit('onDidEndTaskProcess', failed, 1);
    assert.deepStrictEqual(h.revealed, []);
    assert.deepStrictEqual(h.commands, []);
    h.open.clear();
    const unopened = { task: h.task(['main.tex']) };
    h.emit('onDidStartTask', unopened);
    h.emit('onDidStartTaskProcess', unopened);
    h.open.add(pdf);
    h.emit('onDidEndTaskProcess', unopened, 0);
    assert.deepStrictEqual(h.revealed, []);
  });
});
