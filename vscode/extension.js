// Коннектор: вкладка с приложением интеллект-карт, передача текста в карту и сохранение экспорта в проект.
const vscode = require('vscode');
const path = require('path');
const crypto = require('crypto');

const APP_ORIGIN = 'https://natalibondarenko055-cmyk.github.io';
const APP_URL = APP_ORIGIN + '/mindmap-app/app/?vscode=1';

let panel = null, ready = false, pending = null;

function openPanel() {
  if (panel) { panel.reveal(); return; }
  panel = vscode.window.createWebviewPanel('mindmap', 'Интеллект-карты', vscode.ViewColumn.Active,
    { enableScripts: true, retainContextWhenHidden: true });
  panel.onDidDispose(() => { panel = null; ready = false; pending = null; });
  panel.webview.onDidReceiveMessage(async (m) => {
    if (m.type === 'mm:ready') { ready = true; flush(); }
    else if (m.type === 'mm:save') await save(m.name, m.data);
  });
  panel.webview.html = html();
}

function flush() {
  if (panel && ready && pending) { panel.webview.postMessage(pending); pending = null; }
}

async function save(name, data) {
  const safe = path.basename(String(name)) || 'karta';
  const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  const target = await vscode.window.showSaveDialog({
    defaultUri: folder ? vscode.Uri.joinPath(folder.uri, safe) : undefined
  });
  if (!target) return;
  try {
    await vscode.workspace.fs.writeFile(target, new Uint8Array(data));
    vscode.window.showInformationMessage('Сохранено: ' + vscode.workspace.asRelativePath(target));
  } catch (e) {
    vscode.window.showErrorMessage('Не удалось сохранить файл: ' + e.message);
  }
}

async function fromText(uri) {
  const editor = vscode.window.activeTextEditor;
  let doc, text = '';
  const selected = editor && !editor.selection.isEmpty && (!uri || uri.toString() === editor.document.uri.toString());
  if (selected) { doc = editor.document; text = doc.getText(editor.selection); }
  else {
    if (uri) doc = await vscode.workspace.openTextDocument(uri);
    else if (editor) doc = editor.document;
    if (doc) text = doc.getText();
  }
  if (!text.trim()) { vscode.window.showWarningMessage('Выделите текст или откройте файл .md, .txt или .json карты.'); return; }
  const file = path.basename(doc.uri.path);
  const isJson = !selected && /\.json$/i.test(file);
  if (!isJson && text.length > 20000) { vscode.window.showWarningMessage('Текст длиннее 20 000 символов. Выделите часть.'); return; }
  pending = isJson ? { type: 'mm:json', text } : { type: 'mm:text', text, title: file.replace(/\.[^.]+$/, '') };
  openPanel();
  flush();
}

function html() {
  const nonce = crypto.randomBytes(16).toString('base64');
  return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${APP_ORIGIN}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">html,body{margin:0;padding:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%}</style>
</head><body>
<iframe id="app" src="${APP_URL}" allow="clipboard-read; clipboard-write" title="Интеллект-карты"></iframe>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi(), frame = document.getElementById('app'), ORIGIN = '${APP_ORIGIN}';
window.addEventListener('message', async (e) => {
  const d = e.data;
  if (!d) return;
  if (e.source === frame.contentWindow) {
    if (e.origin !== ORIGIN) return;
    if (d.type === 'mm:ready') vscode.postMessage({ type: 'mm:ready' });
    else if (d.type === 'mm:save') vscode.postMessage({ type: 'mm:save', name: d.name, data: await d.blob.arrayBuffer() });
  } else if (d.type === 'mm:text' || d.type === 'mm:json') {
    frame.contentWindow.postMessage(d, ORIGIN);
  }
});
</script>
</body></html>`;
}

exports.activate = (context) => {
  const button = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  button.text = '$(type-hierarchy) Карты';
  button.tooltip = 'Открыть интеллект-карты';
  button.command = 'mindmap.open';
  button.show();
  context.subscriptions.push(button,
    vscode.commands.registerCommand('mindmap.open', openPanel),
    vscode.commands.registerCommand('mindmap.fromText', fromText));
  // карты, созданные Claude (mcp-server.js), открываются сами
  const watcher = vscode.workspace.createFileSystemWatcher('**/mindmaps/*.mindmap.json');
  watcher.onDidCreate((uri) => setTimeout(() => fromText(uri), 300));
  watcher.onDidChange((uri) => setTimeout(() => fromText(uri), 300));
  context.subscriptions.push(watcher);
};
exports.deactivate = () => {};
