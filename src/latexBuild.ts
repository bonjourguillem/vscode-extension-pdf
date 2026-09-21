import * as path from 'path';
import * as vscode from 'vscode';

const supportedCompilers = new Set([
  'latexmk',
  'lualatex',
  'pdflatex',
  'tectonic',
  'xelatex',
]);

interface OpenPdfProvider {
  hasOpenPreview(resource: vscode.Uri): boolean;
  revealPreview(resource: vscode.Uri): void;
}

function getTaskWorkspaceFolder(
  task: vscode.Task,
): vscode.WorkspaceFolder | undefined {
  if (task.scope !== undefined && typeof task.scope !== 'number') {
    return task.scope;
  }

  const workspaceFolders = vscode.workspace.workspaceFolders;
  return workspaceFolders && workspaceFolders.length === 1
    ? workspaceFolders[0]
    : undefined;
}

function resolveTaskVariables(
  value: string,
  taskWorkspaceFolder: vscode.WorkspaceFolder | undefined,
  sourceFile: vscode.Uri | undefined,
): string {
  const filePath =
    sourceFile?.scheme === 'file' ? sourceFile.fsPath : undefined;
  const workspacePath = taskWorkspaceFolder?.uri.fsPath;
  const fileVariables: Record<string, string | undefined> = {
    file: filePath,
    fileDirname: filePath ? path.dirname(filePath) : undefined,
    fileBasename: filePath ? path.basename(filePath) : undefined,
    fileBasenameNoExtension: filePath
      ? path.basename(filePath, path.extname(filePath))
      : undefined,
    fileExtname: filePath ? path.extname(filePath) : undefined,
    relativeFile:
      filePath && workspacePath
        ? path.relative(workspacePath, filePath)
        : undefined,
    relativeFileDirname:
      filePath && workspacePath
        ? path.dirname(path.relative(workspacePath, filePath))
        : undefined,
    workspaceFolderBasename: workspacePath
      ? path.basename(workspacePath)
      : undefined,
    cwd: workspacePath,
  };
  return value.replace(
    /\$\{([^}:]+)(?::([^}]+))?\}/g,
    (match: string, variable: string, folderName: string | undefined) => {
      if (variable !== 'workspaceFolder') {
        return fileVariables[variable] ?? match;
      }
      if (!folderName) {
        return workspacePath ?? match;
      }
      const namedFolder = vscode.workspace.workspaceFolders?.find(
        (folder) => folder.name === folderName,
      );
      return namedFolder?.uri.fsPath ?? match;
    },
  );
}

function resolvePath(
  value: string | undefined,
  relativeTo: string | undefined,
): string | undefined {
  if (!value || /\$\{[^}]+\}/u.test(value)) {
    return undefined;
  }
  if (path.isAbsolute(value)) {
    return path.normalize(value);
  }
  return relativeTo ? path.resolve(relativeTo, value) : undefined;
}

function findLastTexArgument(args: string[]): string | undefined {
  for (let index = args.length - 1; index >= 0; index -= 1) {
    if (/\.tex$/i.test(args[index])) {
      return args[index];
    }
  }
  return undefined;
}

function findOptionValue(
  args: string[],
  optionNames: string[],
): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const lowerArgument = argument.toLowerCase();

    for (const optionName of optionNames) {
      const lowerOptionName = optionName.toLowerCase();
      if (lowerArgument === lowerOptionName) {
        return args[index + 1];
      }
      if (lowerArgument.startsWith(`${lowerOptionName}=`)) {
        return argument.slice(optionName.length + 1);
      }
    }
  }
  return undefined;
}

function stripOuterQuotes(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

export function inferLatexOutputPdf(
  task: vscode.Task,
  sourceFile?: vscode.Uri,
): vscode.Uri | undefined {
  const workspaceFolder = getTaskWorkspaceFolder(task);
  const outputs = vscode.workspace
    .getConfiguration('pdf-preview', workspaceFolder?.uri)
    .get<Record<string, string>>('taskOutputs', {});
  if (Object.prototype.hasOwnProperty.call(outputs, task.name)) {
    const output = outputs[task.name];
    const pdfPath =
      typeof output === 'string'
        ? resolvePath(
            resolveTaskVariables(output, workspaceFolder, undefined),
            workspaceFolder?.uri.fsPath,
          )
        : undefined;
    return pdfPath && /\.pdf$/i.test(pdfPath)
      ? vscode.Uri.file(pdfPath)
      : undefined;
  }

  const execution = task.execution;
  if (!(execution instanceof vscode.ProcessExecution)) {
    return undefined;
  }

  const compiler = path
    .basename(
      stripOuterQuotes(
        resolveTaskVariables(execution.process, workspaceFolder, sourceFile),
      ),
    )
    .replace(/\.exe$/i, '')
    .toLowerCase();
  if (!supportedCompilers.has(compiler) && compiler !== 'node') {
    return undefined;
  }

  const args = execution.args.map((arg) =>
    stripOuterQuotes(resolveTaskVariables(arg, workspaceFolder, sourceFile)),
  );
  const workspacePath = workspaceFolder?.uri.fsPath;
  const cwd = resolvePath(
    execution.options?.cwd
      ? resolveTaskVariables(execution.options.cwd, workspaceFolder, sourceFile)
      : workspacePath,
    workspacePath,
  );
  if (compiler === 'node') {
    if (
      !args[0] ||
      path.basename(args[0]) !== 'build.cjs' ||
      path.basename(path.dirname(args[0])) !== 'source-tracking'
    )
      return undefined;
    const root = resolvePath(findOptionValue(args, ['--root']), cwd);
    const entry = findOptionValue(args, ['--entry']) || 'main.tex';
    const output = findOptionValue(args, ['--output']);
    if (!root || !entry.endsWith('.tex')) return undefined;
    const pdf = resolvePath(output || entry.slice(0, -4) + '.pdf', root);
    return pdf ? vscode.Uri.file(pdf) : undefined;
  }
  const texArgument = findLastTexArgument(args);
  const texPath = texArgument ? resolvePath(texArgument, cwd) : undefined;
  if (!texPath) {
    return undefined;
  }

  const outputBase =
    compiler === 'latexmk' && args.includes('-cd')
      ? path.dirname(texPath)
      : cwd;
  const outputDirectoryArgument = findOptionValue(args, [
    '-outdir',
    '--outdir',
    '-output-directory',
    '--output-directory',
  ]);
  const outputDirectory = outputDirectoryArgument
    ? resolvePath(outputDirectoryArgument, outputBase)
    : outputBase;
  if (!outputDirectory) {
    return undefined;
  }

  const jobName = findOptionValue(args, ['-jobname', '--jobname']);
  if (jobName && /\$\{[^}]+\}/u.test(jobName)) {
    return undefined;
  }
  const outputName = jobName
    ? `${path.basename(jobName)}.pdf`
    : `${path.basename(texPath, path.extname(texPath))}.pdf`;

  return vscode.Uri.file(path.resolve(outputDirectory, outputName));
}

/** Start the configured task which actually produces this PDF. File-dependent
 * tasks are not guessed from the active editor: that editor is now the PDF.
 */
export async function recompilePdf(resource: vscode.Uri): Promise<void> {
  const matches = (task: vscode.Task): boolean =>
    inferLatexOutputPdf(task)?.fsPath === resource.fsPath;
  if (vscode.tasks.taskExecutions.some((running) => matches(running.task))) {
    void vscode.window.showInformationMessage(
      'This PDF is already being compiled.',
    );
    return;
  }
  const candidates = (await vscode.tasks.fetchTasks()).filter(matches);
  if (!candidates.length) {
    throw new Error(
      'No LaTeX build task targets this PDF. Map its task label to the output PDF in pdf-preview.taskOutputs, or configure a direct compiler process task with an explicit .tex input and output path; ${file} refers to the active PDF here.',
    );
  }
  const defaults = candidates.filter((task) => task.group?.isDefault);
  const preferred = defaults.length === 1 ? defaults : candidates;
  const task =
    preferred.length === 1
      ? preferred[0]
      : (
          await vscode.window.showQuickPick(
            preferred.map((candidate) => ({
              label: candidate.name,
              task: candidate,
            })),
            { placeHolder: 'Choose the LaTeX task to recompile this PDF' },
          )
        )?.task;
  if (!task) return;
  // VS Code otherwise saves dirty editors implicitly before executeTask.
  // Keep compilation based on disk contents, including when another editor is dirty.
  const taskSettings = vscode.workspace.getConfiguration('task');
  if (taskSettings.get<string>('saveBeforeRun') !== 'never') {
    await taskSettings.update(
      'saveBeforeRun',
      'never',
      vscode.ConfigurationTarget.Workspace,
    );
  }
  // Another request may have started the build while a picker was open.
  if (!vscode.tasks.taskExecutions.some((running) => matches(running.task))) {
    await vscode.tasks.executeTask(task);
  }
}

export function registerLatexBuildTerminalHandling(
  context: vscode.ExtensionContext,
  provider: OpenPdfProvider,
): void {
  const matchingBuilds = new Map<vscode.TaskExecution, vscode.Uri>();
  const sourceContexts = new Map<
    vscode.TaskExecution,
    vscode.Uri | undefined
  >();

  const rememberBuild = (execution: vscode.TaskExecution): void => {
    const sourceFile = sourceContexts.has(execution)
      ? sourceContexts.get(execution)
      : vscode.window.activeTextEditor?.document.uri;
    sourceContexts.set(execution, sourceFile);
    const outputPdf = inferLatexOutputPdf(execution.task, sourceFile);
    if (outputPdf && provider.hasOpenPreview(outputPdf)) {
      matchingBuilds.set(execution, outputPdf);
    }
  };

  context.subscriptions.push(
    // Capture file variables before the task terminal takes focus. The process
    // event is also useful if VS Code supplies a substituted execution there.
    vscode.tasks.onDidStartTask((event) => rememberBuild(event.execution)),
    vscode.tasks.onDidStartTaskProcess((event) =>
      rememberBuild(event.execution),
    ),
    vscode.tasks.onDidEndTaskProcess((event) => {
      const outputPdf = matchingBuilds.get(event.execution);
      matchingBuilds.delete(event.execution);
      sourceContexts.delete(event.execution);

      if (
        outputPdf &&
        event.exitCode === 0 &&
        provider.hasOpenPreview(outputPdf)
      ) {
        // Reveal the existing panel so its saved page/zoom remain intact. Do
        // not reopen a PDF which the user explicitly closed during compilation.
        provider.revealPreview(outputPdf);
        void vscode.commands.executeCommand('workbench.action.closePanel');
      }
    }),
    vscode.tasks.onDidEndTask((event) => {
      matchingBuilds.delete(event.execution);
      sourceContexts.delete(event.execution);
    }),
  );
}
