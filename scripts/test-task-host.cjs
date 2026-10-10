#!/usr/bin/env node
/*
 * Read-only task configuration + real VS Code task-event integration.
 * Compile first: npm run compile
 * Run: node scripts/test-task-host.cjs --vscode-executable '/path/to/Code'
 * Optional: --tasks '/path/to/project/.vscode/tasks.json'
 *
 * Uses a temporary workspace/profile and inert executable named latexmk. It
 * never runs the copied tasks' compiler or builds/edits user LaTeX documents.
 * Provide a local VS Code executable; this runner never downloads VS Code.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runTests } = require('@vscode/test-electron')

function argument(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

async function runInsideHost() {
  const vscode = require('vscode')
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  const { inferLatexOutputPdf, registerLatexBuildTerminalHandling, recompilePdf } =
    require(path.join(process.env.PDF_TASK_TEST_EXTENSION, 'out/src/latexBuild'))
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath
  const current = vscode.Uri.file(path.join(root, 'Lecture01/lecture01.tex'))
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(current))
  const tasks = await vscode.tasks.fetchTasks()
  const expectedBuilds = new Set([
    'LaTeX: Build main document',
    'LaTeX: Build current document',
  ])
  const builds = tasks.filter(task => expectedBuilds.has(task.name))
  assert.equal(builds.length, 2, 'Expected main/current-document process tasks')
  const inference = builds.map(task => ({
    name: task.name,
    processExecution: task.execution instanceof vscode.ProcessExecution,
    args: task.execution.args,
    cwd: task.execution.options.cwd,
    pdf: inferLatexOutputPdf(task, current)?.fsPath,
  }))
  for (const item of inference) {
    assert.equal(item.processExecution, true)
    assert.equal(item.pdf, path.join(root,
      item.name.includes('current') ? 'Lecture01/lecture01.pdf' : 'main.pdf'))
  }

  const expected = path.join(root, 'Lecture01/lecture01.pdf')
  const reveals = []
  const events = []
  const subscriptions = []
  registerLatexBuildTerminalHandling({ subscriptions }, {
    hasOpenPreview: uri => uri.fsPath === expected || uri.fsPath === path.join(root, 'main.pdf'),
    revealPreview: uri => reveals.push(uri.fsPath),
  })
  for (const [eventName, type] of [
    ['onDidStartTask', 'start'], ['onDidStartTaskProcess', 'process'],
  ]) {
    subscriptions.push(vscode.tasks[eventName](event => events.push({
      type,
      active: vscode.window.activeTextEditor?.document.uri.fsPath,
      args: event.execution.task.execution.args,
    })))
  }
  const currentTask = builds.find(task => task.name.includes('current'))
  const fixture = new vscode.Task(
    currentTask.definition, currentTask.scope, currentTask.name, currentTask.source,
    new vscode.ProcessExecution(path.join(root, '..', 'bin', 'latexmk'),
      currentTask.execution.args, currentTask.execution.options),
  )
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Fixture task timed out')), 15000)
    const subscription = vscode.tasks.onDidEndTaskProcess(event => {
      if (event.execution.task.name === fixture.name) {
        clearTimeout(timer)
        subscription.dispose()
        resolve(event.exitCode)
      }
    })
    subscriptions.push(subscription)
  })
  try {
    await vscode.tasks.executeTask(fixture)
    assert.equal(await done, 0)
    assert.deepEqual(reveals, [expected])
    const mainDone = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Recompile task timed out')), 15000)
      const subscription = vscode.tasks.onDidEndTaskProcess(event => {
        if (event.execution.task.name === 'LaTeX: Build main document') {
          clearTimeout(timer)
          subscription.dispose()
          resolve(event.exitCode)
        }
      })
      subscriptions.push(subscription)
    })
    const diskBefore = fs.readFileSync(current.fsPath, 'utf8')
    const document = await vscode.workspace.openTextDocument(current)
    const edit = new vscode.WorkspaceEdit()
    edit.insert(current, new vscode.Position(0, 0), 'Unsaved changes must stay in the editor.\n')
    assert.equal(await vscode.workspace.applyEdit(edit), true)
    assert.equal(document.isDirty, true)
    await recompilePdf(vscode.Uri.file(path.join(root, 'main.pdf')))
    assert.equal(document.isDirty, true)
    assert.equal(fs.readFileSync(current.fsPath, 'utf8'), diskBefore)
    assert.equal(vscode.workspace.getConfiguration('task').get('saveBeforeRun'), 'never')
    assert.equal(await mainDone, 0)
    assert.deepEqual(reveals, [expected, path.join(root, 'main.pdf')])

    // Build Current LaTeX Document (Cmd+Shift+B) from the source editor and
    // from the PDF preview.
    const taskEnd = name => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${name} timed out`)), 15000)
      const subscription = vscode.tasks.onDidEndTaskProcess(event => {
        if (event.execution.task.name === name) {
          clearTimeout(timer)
          subscription.dispose()
          resolve(event.exitCode)
        }
      })
      subscriptions.push(subscription)
    })
    await vscode.window.showTextDocument(document)
    let built = taskEnd('LaTeX: Build current document')
    await vscode.commands.executeCommand('pdf.preview.buildDocument')
    assert.equal(await built, 0)
    await vscode.commands.executeCommand('vscode.openWith',
      vscode.Uri.file(path.join(root, 'main.pdf')), 'pdf.preview')
    await new Promise(resolve => setTimeout(resolve, 1500))
    built = taskEnd('LaTeX: Build main document')
    await vscode.commands.executeCommand('pdf.preview.buildDocument')
    assert.equal(await built, 0)

    fs.writeFileSync(path.join(root, '..', 'result.json'),
      JSON.stringify({ inference, events, reveals }, null, 2))
  } finally {
    for (const subscription of subscriptions) subscription.dispose()
  }
}

async function main() {
  const executable = argument('--vscode-executable') || process.env.VSCODE_EXECUTABLE_PATH
  if (!executable || !fs.existsSync(executable)) {
    throw new Error('Provide --vscode-executable pointing to a local VS Code executable.')
  }
  if (process.platform === 'win32') {
    throw new Error('The inert compiler fixture currently requires macOS or Linux.')
  }
  const extensionRoot = path.resolve(__dirname, '..')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-local-task-host-'))
  try {
    fs.mkdirSync(path.join(root, 'workspace', '.vscode'), { recursive: true })
    fs.mkdirSync(path.join(root, 'workspace', 'Lecture01'))
    fs.mkdirSync(path.join(root, 'bin'))
    for (const source of ['main.tex', 'Lecture01/lecture01.tex']) {
      fs.writeFileSync(path.join(root, 'workspace', source), 'Temporary task fixture.\n')
    }
    fs.writeFileSync(path.join(root, 'workspace', 'main.pdf'), '%PDF-1.4\n%%EOF\n')
    const tasksFile = argument('--tasks')
    const tasks = tasksFile ? fs.readFileSync(tasksFile, 'utf8') : JSON.stringify({
      version: '2.0.0',
      tasks: [
        { label: 'LaTeX: Build main document', type: 'process', command: 'latexmk',
          args: ['-pdf', '${workspaceFolder}/main.tex'], options: { cwd: '${workspaceFolder}' } },
        { label: 'LaTeX: Build current document', type: 'process', command: 'latexmk',
          args: ['-pdf', '-outdir=${fileDirname}', '${file}'], options: { cwd: '${fileDirname}' } },
      ],
    })
    const safeTasks = JSON.parse(tasks)
    for (const task of safeTasks.tasks) task.command = path.join(root, 'bin', 'latexmk')
    const mainTask = safeTasks.tasks.find(task => task.label === 'LaTeX: Build main document')
    mainTask.command = '/bin/bash'
    mainTask.args = [path.join(root, 'bin', 'latexmk')]
    fs.writeFileSync(path.join(root, 'workspace', '.vscode', 'settings.json'), JSON.stringify({
      'pdf-preview.taskOutputs': { 'LaTeX: Build main document': 'main.pdf' },
    }))
    fs.writeFileSync(path.join(root, 'workspace', '.vscode', 'tasks.json'), JSON.stringify(safeTasks))
    fs.writeFileSync(path.join(root, 'bin', 'latexmk'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    fs.writeFileSync(path.join(root, 'test.js'), `exports.run = ${runInsideHost.toString()};\n`)
    await runTests({
      vscodeExecutablePath: executable,
      extensionDevelopmentPath: extensionRoot,
      extensionTestsPath: path.join(root, 'test.js'),
      extensionTestsEnv: {
        ELECTRON_RUN_AS_NODE: undefined,
        PDF_TASK_TEST_EXTENSION: extensionRoot,
      },
      launchArgs: [
        path.join(root, 'workspace'), '--disable-workspace-trust', '--skip-welcome',
        '--skip-release-notes', '--disable-extensions',
        `--user-data-dir=${path.join(root, 'user-data')}`,
        `--extensions-dir=${path.join(root, 'extensions')}`,
      ],
    })
    process.stdout.write(`${fs.readFileSync(path.join(root, 'result.json'), 'utf8')}\n`)
    process.stdout.write('Task inference, successful-build preview restoration, and Build Current LaTeX Document passed.\n')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
