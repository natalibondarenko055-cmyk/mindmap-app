#!/usr/bin/env node
// MCP-сервер для Claude Code: инструмент create_mindmap пишет карту в mindmaps/*.mindmap.json,
// а расширение VS Code сразу открывает её в приложении. Без зависимостей, работает через stdin/stdout.
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const MAX_NODES = 500, MAX_LEN = 120;
const TOOL = {
  name: 'create_mindmap',
  description: 'Создать интеллект-карту и открыть её в приложении «Интеллект-карты» в VS Code. Используй, когда пользователь просит сделать карту, mind map или схему идей. ' +
    'Узел — это {"t": "короткий текст", "c": [дочерние узлы]}. Тексты узлов до 120 символов, всего не более 500 узлов. ' +
    'Файл сохраняется в папку mindmaps/ проекта.',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Название карты' },
      root: { type: 'object', description: 'Центральный узел: {"t": "...", "c": [...]}', properties: { t: { type: 'string' }, c: { type: 'array', items: { type: 'object' } } }, required: ['t'] }
    },
    required: ['title', 'root']
  }
};

function create(args, dir) {
  let left = MAX_NODES;
  function node(n) {
    if (!n || typeof n.t !== 'string' || !n.t.trim()) throw new Error('у каждого узла должен быть непустой текст "t"');
    if (--left < 0) throw new Error('в карте больше ' + MAX_NODES + ' узлов');
    return { t: n.t.trim().slice(0, MAX_LEN), o: true, c: (Array.isArray(n.c) ? n.c : []).map(node) };
  }
  const title = String((args && args.title) || '').trim().slice(0, 80);
  if (!title) throw new Error('нужно название "title"');
  const root = node(args.root);
  root.dir = 'both';
  const base = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '').slice(0, 40) || 'karta';
  const out = path.join(dir, 'mindmaps');
  fs.mkdirSync(out, { recursive: true });
  // существующие карты не перезаписываем
  for (let i = 1; ; i++) {
    const file = path.join(out, base + (i > 1 ? '_' + i : '') + '.mindmap.json');
    try { fs.writeFileSync(file, JSON.stringify({ title, roots: [root] }, null, 2), { flag: 'wx' }); return { file, count: MAX_NODES - left }; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return null; // уведомления без ответа
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') return ok({ protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mindmap', version: '1.0.0' } });
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: [TOOL] });
  if (method === 'tools/call' && params && params.name === TOOL.name) {
    try {
      const r = create(params.arguments, process.cwd());
      return ok({ content: [{ type: 'text', text: 'Карта сохранена: ' + r.file + ' (узлов: ' + r.count + '). Если папка открыта в VS Code и расширение активно, карта откроется сама.' }] });
    } catch (e) { return ok({ isError: true, content: [{ type: 'text', text: 'Не удалось создать карту: ' + e.message }] }); }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return; }
  const res = handle(msg);
  if (res) process.stdout.write(JSON.stringify(res) + '\n');
});
