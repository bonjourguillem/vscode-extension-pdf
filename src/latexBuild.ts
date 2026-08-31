import * as path from 'path';
import * as vscode from 'vscode';

const latexBuildTaskPrefix = 'LaTeX: Build';
const supportedCompilers = new Set([
  'latexmk',
  'lualatex',
  'pdflatex',
  'tectonic',
  'xelatex',
]);

interface OpenPdfProvider {
  hasOpenPreview(resource: vscode.Uri): boolean;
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
): string {
  return value.replace(
    /\$\{workspaceFolder(?::([^}]+))?\}/g,
    (match: string, folderName: string | undefined) => {
      if (!folderName) {
        return taskWorkspaceFolder?.uri.fsPath || match;
      }

      const namedFolder = vscode.workspace.workspaceFolders?.find(
        (folder) => folder.name === folderName,
      );
      return namedFolder?.uri.fsPath || match;
    },
  );
}

function resolvePath(
  value: string | undefined,
  relativeTo: string | undefined,
): string | undefined {
  if (!value) {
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

export function inferLatexOutputPdf(task: vscode.Task): vscode.Uri | undefined {
  if (!task.name.startsWith(latexBuildTaskPrefix)) {
    return undefined;
  }

  const execution = task.execution;
  if (!(execution instanceof vscode.ProcessExecution)) {
    return undefined;
  }

  const workspaceFolder = getTaskWorkspaceFolder(task);
  const compiler = path
    .basename(
      stripOuterQuotes(
        resolveTaskVariables(execution.process, workspaceFolder),
      ),
    )
    .replace(/\.exe$/i, '')
    .toLowerCase();
  if (!supportedCompilers.has(compiler)) {
    return undefined;
  }

  const args = execution.args.map((arg) =>
    stripOuterQuotes(resolveTaskVariables(arg, workspaceFolder)),
  );
  const workspacePath = workspaceFolder?.uri.fsPath;
  const cwd = resolvePath(
    execution.options?.cwd
      ? resolveTaskVariables(execution.options.cwd, workspaceFolder)
      : workspacePath,
    workspacePath,
  );
  const texArgument = findLastTexArgument(args);
  const texPath = texArgument ? resolvePath(texArgument, cwd) : undefined;
  if (!texPath) {
    return undefined;
  }

  const outputDirectoryArgument = findOptionValue(args, [
    '-outdir',
    '--outdir',
    '-output-directory',
    '--output-directory',
  ]);
  const outputDirectory = outputDirectoryArgument
    ? resolvePath(outputDirectoryArgument, cwd)
    : cwd;
  if (!outputDirectory) {
    return undefined;
  }

  const jobName = findOptionValue(args, ['-jobname', '--jobname']);
  const outputName = jobName
    ? `${path.basename(jobName, path.extname(jobName))}.pdf`
    : `${path.basename(texPath, path.extname(texPath))}.pdf`;

  return vscode.Uri.file(path.resolve(outputDirectory, outputName));
}

export function registerLatexBuildTerminalHandling(
  context: vscode.ExtensionContext,
  provider: OpenPdfProvider,
): void {
  const matchingBuilds = new Map<vscode.TaskExecution, vscode.Uri>();

  context.subscriptions.push(
    vscode.tasks.onDidStartTaskProcess((event) => {
      const outputPdf = inferLatexOutputPdf(event.execution.task);
      if (outputPdf && provider.hasOpenPreview(outputPdf)) {
        matchingBuilds.set(event.execution, outputPdf);
      }
    }),
    vscode.tasks.onDidEndTaskProcess((event) => {
      const outputPdf = matchingBuilds.get(event.execution);
      matchingBuilds.delete(event.execution);

      if (
        outputPdf &&
        event.exitCode === 0 &&
        provider.hasOpenPreview(outputPdf)
      ) {
        vscode.commands.executeCommand('workbench.action.closePanel');
      }
    }),
  );
}
