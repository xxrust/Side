import test from 'node:test';
import assert from 'node:assert/strict';
import {GhosttyPane} from '../src/v2/ghostty-pane.js';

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
    '/open', '/open /tmp/example.agentcv', '/new lid', '/save', '/graph', '/run',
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
    '/model', '/compact', '/clear', '/review', '/mcp', '/status', '/diff', '/help',
    '/init', '/permissions', '/quit', '/op', '/graphite', '/graph why',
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
  const makeElement = () => ({
    children: [],
    append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; },
    setAttribute() {},
  });
  const previousDocument = globalThis.document;
  globalThis.document = {createElement: makeElement};
  t.after(() => { globalThis.document = previousDocument; });
  pane.dock = makeElement();
  delete pane._renderDock;
  send('/gr');
  assert.equal(pane.dock.hidden, false);
  const [strip] = pane.dock.children;
  assert.deepEqual(strip.children.map(btn => btn.textContent), ['/graph']);
  strip.children[0].onclick();
  assert.deepEqual(commands, ['/graph']);
  assert.deepEqual(ptyWrites, ['/gr', '\x15']);
  assert.equal(pane.dock.hidden, true);

  send('/cv-help');
  send('\r');
  assert.ok(pane.dock.children[0].children.some(btn => btn.textContent === '/open'));
  assert.deepEqual(commands, ['/graph']);
  assert.deepEqual(ptyWrites.slice(-2), ['/cv-help', '\x15']);
});

test('the textarea fallback and companion commands also work in local preview', async t => {
  const {send, pane, ptyWrites, commands, localOutput} = createPane(t, {live: false});
  pane.term.textarea.value = '/';
  pane.term.textarea.dispatchEvent(Object.assign(new Event('input'), {data: '/'}));
  send('gc');
  await send('\r');
  assert.deepEqual(commands, ['/gc']);
  assert.deepEqual(ptyWrites, []);
  assert.ok(localOutput.some(line => line.includes('完成 /gc')));
});
