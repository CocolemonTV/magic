import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const options = { timeout: 15000, encoding: 'utf8' }

export function parseErrors(output) {
  const errors = []
  for (const block of output.trimEnd().split(/\r?\n\r?\n/)) {
    const [header, , marker, ...message] = block.split(/\r?\n/)
    const at = /^(.+):(\d+):(\d+)$/.exec(header)
    const underline = /^\s*\|\s*(\^+)$/.exec(marker)
    if (!at || !underline || !message.length) continue
    errors.push({
      file: at[1], line: Number(at[2]) - 1, column: Number(at[3]) - 1,
      length: underline[1].length, message: message.join('\n')
    })
  }
  return errors
}

async function check(command, file) {
  try {
    await run(command, ['check', file], { ...options, cwd: dirname(file) })
    return []
  } catch (error) {
    if (error.code === 2) {
      const errors = parseErrors(error.stderr || error.stdout)
      if (errors.length) return errors
    }
    throw error
  }
}

async function format(command, text) {
  const folder = await mkdtemp(join(tmpdir(), 'magic-fmt-'))
  try {
    const file = join(folder, 'buffer.magic')
    await writeFile(file, text)
    await run(command, ['fmt', file], options)
    return await readFile(file, 'utf8')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

export function activate(vscode, context) {
  const { workspace, languages, Range, Diagnostic, DiagnosticSeverity, Uri, TextEdit } = vscode
  const command = () => workspace.getConfiguration('magic').get('commandPath', 'magic')
  const report = error => vscode.window.showErrorMessage('Magic: ' + (error.stderr || error.message))
  // A check can also report errors in imported files.
  const checks = new Map()

  function clear(document) {
    const current = checks.get(document.fileName)
    if (!current) return
    checks.delete(document.fileName)
    current.dispose()
  }

  async function saved(document) {
    if (document.languageId !== 'magic' || document.uri.scheme !== 'file') return
    clear(document)
    const file = document.fileName
    const current = languages.createDiagnosticCollection()
    checks.set(file, current)
    try {
      const errors = await check(command(), file)
      if (checks.get(file) !== current) return
      const groups = new Map()
      for (const { file: path, line, column, length, message } of errors) {
        const target = resolve(dirname(file), path)
        const range = new Range(line, column, line, column + length)
        const diagnostic = new Diagnostic(range, message, DiagnosticSeverity.Error)
        diagnostic.source = 'magic'
        if (!groups.has(target)) groups.set(target, [])
        groups.get(target).push(diagnostic)
      }
      for (const [path, items] of groups) current.set(Uri.file(path), items)
    } catch (error) {
      if (checks.get(file) === current) report(error)
    }
  }

  async function provideDocumentFormattingEdits(document, _, token) {
    const text = document.getText()
    const version = document.version
    try {
      const formatted = await format(command(), text)
      if (token.isCancellationRequested || version !== document.version || text === formatted) return []
      const range = new Range(document.positionAt(0), document.positionAt(text.length))
      return [TextEdit.replace(range, formatted)]
    } catch (error) {
      if (!token.isCancellationRequested) report(error)
      return []
    }
  }

  context.subscriptions.push(
    { dispose() { for (const current of checks.values()) current.dispose() } },
    workspace.onDidSaveTextDocument(saved),
    workspace.onDidCloseTextDocument(clear),
    languages.registerDocumentFormattingEditProvider({ language: 'magic', scheme: 'file' },
      { provideDocumentFormattingEdits })
  )
}
