import test from 'node:test';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {GhosttyPane} from '../src/v2/ghostty-pane.js';
import {CommandPalette} from '../src/v2/projections.js';
import {SessionStore} from '../src/v2/session-store.js';

function useDock(t, pane) {
  const makeElement = () => ({
    children: [],
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; },
    setAttribute() {},
  });
  const previousDocument = globalThis.document;
  globalThis.document = {createElement: makeElement};
  t.after(() => { globalThis.document = previousDocument; });
  pane.dock = makeElement();
  delete pane._renderDock;
}

function createPane(t, {live = true} = {}) {
  const ptyWrites = [];
  const localOutput = [];
  const commands = [];
  const toasts = [];
  let onData;
  const previousTauri = globalThis.isTauri;
  globalThis.isTauri = live;
  t.after(() => { globalThis.isTauri = previousTauri; });
  const pane = Object.assign(Object.create(GhosttyPane.prototype), {
    pty: live ? {exited: false} : null,
    ptyDraftLine: '',
    localLine: '',
    localHistory: [],
    store: {
      async executeSlashCommand(line) {
        commands.push(line);
        return {ok: true, text: `完成 ${line}`};
      },
      emitChange(event, detail) {
        if (event === 'toast') toasts.push(detail);
      },
    },
    term: {
      textarea: Object.assign(new EventTarget(), {value: '', focus() {}}),
      onData(callback) { onData = callback; },
      write(text) { localOutput.push(text); },
      writeln(text) { localOutput.push(text); },
    },
    _writePty(data) { ptyWrites.push(data); },
    _renderDock() {},
  });
  pane._bindTerminalInput();
  return {pane, ptyWrites, localOutput, commands, toasts, send: data => onData(data)};
}

test('AgentCV commands clear the draft and dispatch locally without sending Enter', async t => {
  const {send, pane, ptyWrites, commands, toasts} = createPane(t);
  const lines = [
    '/open', '/open /tmp/example.agentcv', '/new-project', '/new-project lid', '/save', '/graph', '/run',
    '/batch', '/ontology', '/matrix', '/history', '/gc', '/define', '/implement',
    '/verify', '/pin', '/unpin', '/focus [img:a]',
  ];
  for (const line of lines) {
    send(line);
    await send('\r');
    assert.equal(pane.ptyDraftLine, '');
  }
  assert.deepEqual(commands, lines);
  assert.deepEqual(ptyWrites, lines.flatMap(line => [line, '\x15']));
  assert.equal(toasts.length, lines.length);
});

test('native commands and ambiguous drafts pass through byte-for-byte', t => {
  const {send, ptyWrites, commands} = createPane(t);
  const lines = [
    '/new', '/model', '/compact', '/clear', '/review', '/mcp', '/status', '/diff', '/help',
    '/init', '/permissions', '/skills', '/hooks', '/presets', '/ide', '/vim', '/voice',
    '/fast', '/goal', '/quit', '/op', '/graphite', '/graph why',
    'say /graph', '/graph\x1b[D', '/graph\x1b', '/graph\t', '/graph\n/model',
  ];
  for (const line of lines) {
    send(line);
    send('\r');
  }
  assert.deepEqual(ptyWrites, lines.flatMap(line => [line, '\r']));
  for (const data of ['/graph', '\x1b[D', '\r', '\x1b[A', '/open', '\r']) send(data);
  assert.deepEqual(ptyWrites.slice(-6), ['/graph', '\x1b[D', '\r', '\x1b[A', '/open', '\r']);
  assert.deepEqual(commands, []);
});

test('the AgentCV slash strip hides as soon as /mo is typed and /model reaches the PTY', t => {
  const {send, pane, ptyWrites, commands} = createPane(t);
  useDock(t, pane);
  send('/');
  assert.equal(pane.dock.hidden, false);
  send('m');
  assert.equal(pane.dock.hidden, false);
  send('o');
  assert.equal(pane.dock.hidden, true);
  assert.deepEqual(pane.dock.children, []);
  send('del');
  send('\r');
  assert.equal(pane.dock.hidden, true);
  assert.deepEqual(ptyWrites, ['/', 'm', 'o', 'del', '\r']);
  assert.deepEqual(commands, []);
});

test('prompt edits and terminal replies preserve routing for known drafts', t => {
  const {send, pane, ptyWrites, commands} = createPane(t);
  for (const data of ['/model', '\x03', '/compact', '\x15', '/grapx', '\x7f', 'h']) send(data);
  pane.pty.queryReplies = '';
  send('\x1b[1;1R');
  assert.equal(pane.pty.queryReplies, '\x1b[1;1R');
  pane.pty.queryReplies = null;
  send('\r');
  assert.deepEqual(ptyWrites.slice(-2), ['\x1b[1;1R', '\x15']);
  assert.deepEqual(commands, ['/graph']);
});

test('WKWebView IME fallback forwards exact text once in both event orders', t => {
  const {send, pane, ptyWrites} = createPane(t);
  const textarea = pane.term.textarea;
  // Model Ghostty's synchronous onData emission when compositionend bubbles.
  textarea.addEventListener('compositionend', ev => send(ev.data));
  const emit = (type, props = {}) =>
    textarea.dispatchEvent(Object.assign(new Event(type, {bubbles: true, cancelable: true}), props));
  const input = (text, props) => {
    textarea.value = text;
    emit('input', {data: text, inputType: 'insertText', ...props});
  };

  emit('keydown', {key: 'Process', keyCode: 229});
  assert.equal(emit('beforeinput', {data: '/'}), true);
  input('/');
  assert.equal(textarea.value, '');
  assert.deepEqual(ptyWrites, ['/']);
  emit('compositionend', {data: '/'});
  assert.deepEqual(ptyWrites, ['/']);

  emit('compositionstart');
  input('中', {isComposing: true});
  assert.equal(textarea.value, '中');
  emit('compositionend', {data: '中文'});
  input('中文');
  emit('keydown', {keyCode: 229});
  input('、@#：？');
  assert.deepEqual(ptyWrites, ['/', '中文', '、@#：？']);
  assert.equal(textarea.value, '');

  emit('keydown', {key: '/'});
  send('/');
  emit('paste');
  input('标注、图像', {inputType: 'insertFromPaste'});
  assert.deepEqual(ptyWrites, ['/', '中文', '、@#：？', '/', '标注、图像']);
});

test('a suggestion click executes immediately and /cv-help opens the full strip', t => {
  const {send, pane, ptyWrites, commands} = createPane(t);
  useDock(t, pane);
  send('/gr');
  assert.equal(pane.dock.hidden, false);
  const [strip] = pane.dock.children;
  const [options, note] = strip.children;
  const [, button] = options.children;
  assert.deepEqual(options.children.map(child => child.textContent), ['AgentCV:', '/graph']);
  assert.match(note.textContent, /CLI 原生命令/);
  button.onclick();
  assert.deepEqual(commands, ['/graph']);
  assert.deepEqual(ptyWrites, ['/gr', '\x15']);
  assert.equal(pane.dock.hidden, true);

  send('/cv-help');
  send('\r');
  assert.ok(pane.dock.children[0].children[0].children.some(btn => btn.textContent === '/open'));
  assert.deepEqual(commands, ['/graph']);
  assert.deepEqual(ptyWrites.slice(-2), ['/cv-help', '\x15']);
  send('/cv help');
  send('\r');
  assert.equal(pane.showSlashHelp, true);
  assert.deepEqual(ptyWrites.slice(-2), ['/cv help', '\x15']);
});

test('command help opens from the default palette, search, or either slash spelling', async t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM();
  window.Element.prototype.scrollIntoView = () => {};
  const previous = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = previous; window.close(); });
  const store = {activity: {}, project: {data: {}}};
  const palette = new CommandPalette({store});
  document.body.append(palette.backdrop);
  palette.open();
  const helpIndex = palette.items.findIndex(item => item.help);
  assert.ok(helpIndex >= 0);
  palette.options[helpIndex].click();
  assert.equal(palette.help.hidden, false);
  assert.match(palette.help.textContent, /\/open.*打开.*项目/);
  palette.help.querySelector('button').click();
  for (const query of ['速查', '/cv-help', '/cv help']) {
    palette.input.value = query;
    palette.input.oninput();
    assert.equal(palette.items[0].help, true);
    await palette._execute();
    assert.equal(palette.help.hidden, false);
    palette.help.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    assert.equal(palette.help.hidden, true);
    assert.equal(document.activeElement, palette.input);
  }
});

test('the command palette sends native commands verbatim to the PTY and keeps AgentCV commands local', async t => {
  const {pane, ptyWrites, commands} = createPane(t);
  let focuses = 0;
  pane.term.textarea.focus = () => { focuses++; };
  pane.store.project = {data: {images: [{id: '1', name: '/model'}]}};
  const palette = Object.assign(Object.create(CommandPalette.prototype), {
    input: {},
    store: pane.store,
    selectedIdx: 0,
    close() {},
    onRunTerminalCommand: line => pane.sendTerminalCommand(line),
  });

  for (const line of ['/new', '/model', '/mcp', '/compact  ', '/new-project lid', '/gc', '/pin']) {
    palette.input.value = line;
    palette.items = palette._catalog().filter(item => item.title.includes(line.trim()));
    await palette._execute();
  }
  assert.deepEqual(ptyWrites, ['/new\r', '/model\r', '/mcp\r', '/compact  \r']);
  assert.equal(focuses, 4);
  assert.deepEqual(commands, ['/new-project lid', '/gc', '/pin']);
});

test('the textarea fallback and companion commands also work in local preview', async t => {
  const {send, pane, ptyWrites, commands, localOutput} = createPane(t, {live: false});
  pane.term.textarea.value = '/';
  pane.term.textarea.dispatchEvent(Object.assign(new Event('input'), {data: '/'}));
  send('gc');
  await send('\r');
  send('/new-project alpha');
  await send('\r');
  send('draft');
  await pane.sendTerminalCommand('/new-project lid');
  assert.deepEqual(commands, ['/gc', '/new-project alpha', '/new-project lid']);
  assert.deepEqual(ptyWrites, []);
  assert.ok(localOutput.some(line => line.includes('完成 /gc')));
});

test('/open lists recent projects in the palette, falls back to system dialog, and ⌘K searches recent projects', async t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM();
  window.Element.prototype.scrollIntoView = () => {};
  const previous = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = previous; window.close(); });

  const store = new SessionStore();
  const openedPaths = [];
  let dialogOpens = 0;
  store.openProjectByPath = async path => { openedPaths.push(path); return {ok: true, text: `已打开 ${path}`}; };
  store.openProjectDialog = async () => { dialogOpens++; return {ok: true, text: '打开系统文件框'}; };

  const palette = new CommandPalette({store});
  document.body.append(palette.backdrop);

  // Without recent projects, /open goes straight to the OS file dialog
  await store.executeSlashCommand('/open');
  assert.equal(dialogOpens, 1);
  assert.equal(palette.isOpen(), false);

  // With recent projects, /open opens the recent project picker with non-current selected first
  const managedPath = '/Users/me/Library/Application Support/studio.agentcv.desktop/workspaces/uuid-1/padC-离线测量.agentcv';
  const externalPath = '/Users/me/11-keyence/padC.agentcv';
  const olderPath = '/Users/me/13-cv/Lid-Pkg.agentcv';
  store.projectPath = managedPath;
  store.companionState = {
    schema: 'agentcv-v2-companion-1',
    lastProjectPath: managedPath,
    projects: {
      [olderPath]: {savedAt: 100},
      [managedPath]: {savedAt: 300},
      [externalPath]: {savedAt: 200},
    },
  };

  await store.executeSlashCommand('/open');
  assert.equal(palette.isOpen(), true);
  assert.equal(palette.mode, 'projects');
  assert.deepEqual(palette.items.map(it => it.title), ['padC-离线测量', 'padC', 'Lid-Pkg', '浏览系统文件夹…']);
  assert.deepEqual(palette.items.map(it => it.hint), ['当前 · 工作区', '11-keyence', '13-cv', '打开其他路径']);
  assert.equal(palette.selectedIdx, 1);

  // Pressing Enter opens the highlighted recent project
  await palette._execute();
  assert.equal(palette.isOpen(), false);
  assert.deepEqual(openedPaths, [externalPath]);

  // Filtering by folder name in /open picker and selecting browse fallback
  await store.executeSlashCommand('/open');
  palette.input.value = '13-cv';
  palette.input.oninput();
  assert.deepEqual(palette.items.map(it => it.title), ['Lid-Pkg', '浏览系统文件夹…']);
  await palette._execute();
  assert.deepEqual(openedPaths, [externalPath, olderPath]);

  await store.executeSlashCommand('/open');
  palette.options.at(-1).click();
  assert.equal(dialogOpens, 2);

  // Explicit path still bypasses picker
  await store.executeSlashCommand('/open /tmp/direct.agentcv');
  assert.equal(palette.isOpen(), false);
  assert.deepEqual(openedPaths, [externalPath, olderPath, '/tmp/direct.agentcv']);

  // Standard ⌘K search also finds recent projects
  palette.open();
  palette.input.value = '11-keyence';
  palette.input.oninput();
  assert.equal(palette.items[0].title, '项目 · padC');
  await palette._execute();
  assert.deepEqual(openedPaths.at(-1), externalPath);
});
