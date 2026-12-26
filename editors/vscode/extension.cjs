// VS Code loads the extension entry point with require.
exports.activate = async context => {
  const { activate } = await import('./magic.mjs')
  activate(require('vscode'), context)
}
