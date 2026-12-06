/**
 * AgentCV v2 True Ghostty Terminal Pane.
 *
 * - Powered by `ghostty-web` (Ghostty's real Zig `libghostty-vt` compiled to WASM + CanvasRenderer).
 * - In Tauri desktop mode: attached to a real POSIX PTY (`ghostty_pty.rs`) running `codex` / `agy` / `claude` / `zsh`
 *   with AgentCV's local loopback MCP bridge (`agentcv-mcp.mjs`) auto-wired, plus 1-click pop-out to external `/Applications/Ghostty.app`.
 * - In Browser/QA preview mode: runs the exact same real `ghostty-web` WASM terminal with an interactive local ANSI CLI
 *   executing `/new-project`, `/open`, `/save`, `/run`, `/graph`, `/ontology`, `/matrix`, `/history`, `/focus`, and visual co-annotation demos.
 * - Bidirectional Visual <-> Ghostty links:
 *     Stage -> Ghostty: `injectToken()` pastes `@roi:未焊_23#1` via bracketed paste straight into PTY.
 *     Ghostty -> Stage: Custom `ILinkProvider` turns `[img:...]`, `[roi:...]`, `[overlay:...]`, `[diff:a|b]`, `[node:...]`
 *                       into hover-preview + click-jump links.
 */

import {COMPANION_COMMANDS, isCommandHelp} from './companion-commands.js';
import {Ghostty, init as initGhostty, Terminal as GhosttyTerminal, FitAddon} from 'ghostty-web';
import {invoke, isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {parseTerminalTokens, parsePromptReferences} from './visual-ref-protocol.js';

const GHOSTTY_INDUSTRIAL_THEME = Object.freeze({
  background: '#0d0f13',
  foreground: '#e2e8f0',
  cursor: '#38bdf8',
  cursorAccent: '#0d0f13',
  selectionBackground: 'rgba(56, 189, 248, 0.28)',
  black: '#11161f',
  red: '#f87171',
  green: '#34d399',
  yellow: '#eab308',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#38bdf8',
  white: '#cbd5e1',
  brightBlack: '#475569',
  brightRed: '#fca5a5',
  brightGreen: '#6ee7b7',
  brightYellow: '#fde047',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#7dd3fc',
  brightWhite: '#f8fafc',
});

// The bundled Ghostty WASM handles DSR itself, but lacks DA1 and OSC 10/11 replies.
const TERMINAL_QUERY = /\x1b(?:\[0?c|\](1[01]);\?(?:\x07|\x1b\\))/g;
const PARTIAL_TERMINAL_QUERY = /\x1b(?:\[0?|\](?:1(?:[01](?:;(?:\?\x1b?)?)?)?)?)?$/;
const TERMINAL_QUERY_RESPONSE = /\x1b(?:\[\?[\d;]+c|\](1[01]);[^\x07\x1b]*(?:\x07|\x1b\\))/g;
const TERMINAL_QUERY_REPLIES = {
  da1: '\x1b[?62;22c',
  10: '\x1b]10;rgb:e2e2/e8e8/f0f0\x1b\\',
  11: '\x1b]11;rgb:0d0d/0f0f/1313\x1b\\',
};
const queryDecoder = new TextDecoder('latin1');

export function createOsc8Tracker() {
  const links = [];
  let tail = '';
  let uri = '';
  let label = '';
  // Complete OSC/CSI/ESC sequences, an incomplete sequence at the end, or plain text.
  const tokens = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~])|(?<tail>\x1b(?:\][^\x07\x1b]*\x1b?|\[[0-?]*[ -/]*|[ -/]*)$)|\x1b[ -/]*[0-~]|[^\x1b]+/g;
  const osc8 = /^\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)$/;
  const normalize = text => text.replace(/\s+/g, ' ');

  return {
    ingest(chunk) {
      const output = tail + chunk;
      tail = '';
      for (const match of output.matchAll(tokens)) {
        const [token] = match;
        if (match.groups.tail) {
          tail = token.length <= 16384 ? token : '';
          break;
        }
        const hyperlink = token.match(osc8);
        if (hyperlink) {
          if (uri && label.trim()) {
            links.unshift({label: normalize(label), uri});
            if (links.length > 200) links.pop();
          }
          uri = hyperlink[1];
          label = '';
        } else if (uri && !token.startsWith('\x1b')) {
          label += token.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
          if (label.length > 16384) {
            label = '';
            uri = '';
          }
        }
      }
    },
    resolve(runText) {
      const text = normalize(runText);
      const trimmed = text.trim();
      if (!trimmed) return null;
      return (links.find(link => link.label === text) ||
        links.find(link => link.label.trim() === trimmed) ||
        links.find(({label}) => (trimmed.length >= 2 && label.trim().includes(trimmed)) ||
          trimmed.includes(label.trim())))?.uri ?? null;
    },
  };
}

function terminalLinkRow(line) {
  const row = {text: '', startCols: [], endCols: [], runs: [], length: line.length, wrapped: line.isWrapped};
  let run = null;
  for (let col = 0; col < line.length; col++) {
    const cell = line.getCell(col);
    const width = cell?.getWidth() ?? 1;
    if (width === 0) continue;
    const chars = cell?.getChars() || ' ';
    const id = cell?.getHyperlinkId() ?? 0;
    const end = col + width - 1;
    if (id > 0) {
      if (run?.id !== id) {
        run = {id, text: '', start: col, end};
        row.runs.push(run);
      }
      run.text += chars;
      run.end = end;
    } else {
      run = null;
    }
    row.text += chars;
    for (let i = 0; i < chars.length; i++) {
      row.startCols.push(col);
      row.endCols.push(end);
    }
  }
  return row;
}

const TERMINAL_PROMPT_OR_BORDER = /^\s*(?:› |[─└])/;
const TERMINAL_BULLET = /^\s*• /;

function stitchTerminalRows(getRow, lineNumber) {
  let startY = lineNumber;
  let endY = lineNumber;
  const line = getRow(lineNumber).text;
  if (line.trim() && !TERMINAL_PROMPT_OR_BORDER.test(line)) {
    while (startY > Math.max(0, lineNumber - 3) && !TERMINAL_BULLET.test(getRow(startY).text)) {
      const prev = getRow(startY - 1)?.text;
      if (!prev?.trim() || TERMINAL_PROMPT_OR_BORDER.test(prev)) break;
      startY--;
    }
    while (endY < lineNumber + 3) {
      const next = getRow(endY + 1)?.text;
      if (!next?.trim() || TERMINAL_PROMPT_OR_BORDER.test(next) || TERMINAL_BULLET.test(next)) break;
      endY++;
    }
  }

  let text = '';
  const cellMap = [];
  for (let y = startY; y <= endY; y++) {
    const row = getRow(y);
    const end = row.text.trimEnd().length;
    const start = y === startY ? 0 : row.text.match(/^ {0,4}/)[0].length;
    // Codex positions continuation rows explicitly, so the buffer's wrap flag can be false.
    // Join at the last occupied cell without adding a separator or copying the continuation indent.
    text += row.text.slice(start, end);
    for (let i = start; i < end; i++) {
      cellMap.push({y, startCol: row.startCols[i], endCol: row.endCols[i]});
    }
  }
  return {text, cellMap};
}

const BARE_FILE = /(?<![^\s\x22'\x60<([{=，。；：、])(?:(?:file:\/\/|\/|[a-z]:[\\/])[^\s\x22'\x60<>\[\]{}]+?\.(?:png|jpe?g|bmp|webp|gif|tiff?|md|json|txt|pdf))(?=$|[\s\x22'\x60>\])},;!?，。；：、]|\.(?=\s|$))/gi;
const QUOTED_FILE = /([\x22'\x60])((?:file:\/\/|\/|[a-z]:[\\/])[^\x22'\x60\r\n]+?\.(?:png|jpe?g|bmp|webp|gif|tiff?|md|json|txt|pdf))\1/gi;

const PROMPT_CONTROL = /[\x00-\x1f\x7f]/;
const BRACKETED_PASTE = /^\x1b\[200~([\s\S]*)\x1b\[201~$/;

function companionCommand(line) {
  if (!line?.startsWith('/') || PROMPT_CONTROL.test(line)) return null;
  if (isCommandHelp(line)) return '/cv-help';
  const [name, arg] = line.trimEnd().split(/\s+/, 2);
  const command = COMPANION_COMMANDS.get(name.toLowerCase());
  return command && (!arg || command[0]) ? name.toLowerCase() : null;
}

function tomlString(value) {
  return JSON.stringify(value).replace(/\x7f/g, '\\u007f');
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const VALID_CLI_PROFILES = ['codex', 'agy', 'claude', 'shell'];
const CLI_PROFILE_STORAGE_KEY = 'agentcv-v2-cli-profile';

function savedCliProfile(store) {
  const fromState = store?.companionState?.lastCliProfile;
  if (VALID_CLI_PROFILES.includes(fromState)) return fromState;
  try {
    const fromStorage = globalThis.localStorage?.getItem(CLI_PROFILE_STORAGE_KEY);
    if (VALID_CLI_PROFILES.includes(fromStorage)) return fromStorage;
  } catch { /* ignore */ }
  return 'codex';
}

export class GhosttyPane {
  constructor({store, onHoverToken, onFlipSplit, onReturnToStage, onOpenExternalLink}) {
    this.store = store;
    this.onHoverToken = onHoverToken;
    this.onFlipSplit = onFlipSplit;
    this.onReturnToStage = onReturnToStage;
    this.onOpenExternalLink = onOpenExternalLink;

    this.root = el('aside', 'v2-ghostty-pane');
    this.root.setAttribute('aria-label', 'Ghostty 终端');

    // 28px razor-thin Ghostty header
    this.header = el('header', 'v2-ghostty-head');
    this.profileSelect = el('select', 'v2-ghostty-select');
    this.profileSelect.setAttribute('aria-label', '终端 CLI 引擎');
    for (const [val, label] of [['codex', 'codex'], ['agy', 'agy'], ['claude', 'claude'], ['shell', 'zsh']]) {
      const opt = el('option', '', label);
      opt.value = val;
      this.profileSelect.append(opt);
    }
    this.profileSelect.value = savedCliProfile(store);
    this.mcpBadge = el('span', 'v2-ghostty-badge', 'MCP · 待命');
    this.directiveBadge = el('span', 'v2-ghostty-directive');
    this.directiveBadge.hidden = true;

    const leftHead = el('div', 'v2-ghostty-head-group');
    leftHead.append(el('span', 'v2-ghostty-brand', 'GHOSTTY'), this.profileSelect, this.mcpBadge, this.directiveBadge);

    const rightHead = el('div', 'v2-ghostty-head-group');
    this.popoutBtn = el('button', 'v2-ghostty-btn', '↗ 外部 Ghostty');
    this.popoutBtn.type = 'button';
    this.popoutBtn.title = '在系统 /Applications/Ghostty.app 中打开并自动挂载同一 MCP 会话';
    this.popoutBtn.onclick = () => this.openExternalGhostty();

    this.flipBtn = el('button', 'v2-ghostty-btn', '⇅');
    this.flipBtn.type = 'button';
    this.flipBtn.title = '切换右栏 / 底栏分屏 (⌘⇧J)';
    this.flipBtn.onclick = () => this.onFlipSplit?.();

    this.restartBtn = el('button', 'v2-ghostty-btn', '↻');
    this.restartBtn.type = 'button';
    this.restartBtn.title = '重启终端会话';
    this.restartBtn.onclick = () => this.respawn({fresh: false});

    this.freshBtn = el('button', 'v2-ghostty-btn', '新对话');
    this.freshBtn.type = 'button';
    this.freshBtn.title = '开启全新终端对话（原对话已保存在 /resume）';
    this.freshBtn.onclick = () => this.respawn({fresh: true});

    this.projectBtn = el('button', 'v2-ghostty-btn', 'cd 项目');
    this.projectBtn.type = 'button';
    this.projectBtn.title = '在当前项目目录中重启终端会话';
    this.projectBtn.hidden = true;
    this.projectBtn.onclick = () => this.respawn();

    rightHead.append(this.projectBtn, this.popoutBtn, this.flipBtn, this.restartBtn, this.freshBtn);
    this.header.append(leftHead, rightHead);

    // Real Ghostty WASM canvas host
    this.termHost = el('div', 'v2-ghostty-host');

    // Slash suggestions and pending visual result chips.
    this.dock = el('div', 'v2-ghostty-dock');
    this.dock.hidden = true;

    this.root.append(this.header, this.termHost, this.dock);

    this.term = null;
    this.fitAddon = null;
    this.pty = null;
    this.ptyDraftLine = '';
    this.showSlashHelp = false;
    this.ptyStarting = false;
    this.spawnSequence = 0;
    this.spawnQueue = Promise.resolve();
    this.disposed = false;
    this.localLine = '';
    this.localHistory = [];
    this.localHistoryIdx = -1;
    this.unlisteners = [];

    this.freshBtn.hidden = !['codex', 'agy'].includes(this.profileSelect.value);
    this.profileSelect.onchange = () => {
      const value = this.profileSelect.value;
      this.freshBtn.hidden = !['codex', 'agy'].includes(value);
      try { globalThis.localStorage?.setItem(CLI_PROFILE_STORAGE_KEY, value); } catch { /* ignore */ }
      this.store.setPreferredCliProfile?.(value);
      this.respawn();
    };
    this._bindStore();
  }

  _bindStore() {
    this.store.addEventListener('companion-state-loaded', () => {
      const saved = this.store.companionState?.lastCliProfile;
      if (VALID_CLI_PROFILES.includes(saved) && this.profileSelect.value !== saved) {
        this.profileSelect.value = saved;
        this.freshBtn.hidden = !['codex', 'agy'].includes(saved);
        try { globalThis.localStorage?.setItem(CLI_PROFILE_STORAGE_KEY, saved); } catch { /* ignore */ }
      }
    });
    this.store.addEventListener('bridge-ready', () => {
      this.mcpBadge.textContent = 'MCP ●';
      this.mcpBadge.classList.add('is-live');
    });
    this.store.addEventListener('directive-changed', e => {
      const d = e.detail?.directive;
      this.directiveBadge.hidden = !d;
      if (d) this.directiveBadge.textContent = `/${d}`;
    });
    this.store.addEventListener('chip-added', () => this._renderDock());
    this.store.addEventListener('presentation-applied', () => this._renderDock());
    this.store.addEventListener('saved', () => this._updateProjectButton());
    this.store.addEventListener('project-loaded', e => {
      this._updateProjectButton();
      if (e.detail?.switched && this.term) {
        this.localLine = '';
        this.localHistory = [];
        this.localHistoryIdx = -1;
        this._resetPtyDraft();
        this.term.reset?.();
        this.term.clear?.();
        if (isTauri()) this.spawnPty({fresh:Boolean(e.detail.fresh)});
      }
      if (!isTauri() && this.term) {
        const title = e.detail?.title || this.store.projectTitle;
        const count = e.detail?.imageCount ?? 0;
        this.term.writeln(`\r\n\x1b[38;5;244m[stage]\x1b[0m 已载入 \x1b[1m${title}\x1b[0m（${count} 张图像）`);
        this._writeLocalPrompt();
      }
    });
  }

  async mount() {
    try {
      const ghostty = await Ghostty.load('/ghostty-vt.wasm').catch(async () => {
        await initGhostty();
        return undefined;
      });
      if (this.disposed) return;
      this.term = new GhosttyTerminal({
        ghostty,
        fontFamily: '"JetBrains Mono", "SF Mono", Menlo, Monaco, "PingFang SC", monospace',
        fontSize: 13,
        cursorBlink: true,
        cursorStyle: 'bar',
        scrollback: 6000,
        theme: GHOSTTY_INDUSTRIAL_THEME,
      });
      this.term.open(this.termHost);
    } catch (err) {
      this.term?.dispose();
      this.term = null;
      if (!this.disposed) {
        this.termHost.textContent = `[ghostty] 终端初始化失败：${err?.message || err}`;
      }
      return;
    }
    this.fitAddon = new FitAddon();
    this.term.loadAddon(this.fitAddon);

    // Ghostty's selection handler focuses the host. Keep the IME target on its textarea.
    this.termHost.tabIndex = -1;
    this.termHost.addEventListener('focus', () => this.focus());
    this.termHost.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      if (e.target === this.termHost) e.preventDefault();
      this.focus();
    }, {capture: true});
    this.termHost.addEventListener('click', () => this.focus());

    // Command shortcuts bubble to the workbench. On macOS, Control belongs to the PTY.
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
    this.term.attachCustomKeyEventHandler(ev => {
      if (!['k', 'g', 'o', 'j', 'b', 's', '1', '2', '3', '4', '5'].includes(ev.key.toLowerCase())) return false;
      if (isMac && ev.ctrlKey && !ev.metaKey) {
        ev.stopPropagation();
        return false;
      }
      return ev.metaKey || ev.ctrlKey;
    });

    // Forward SGR mouse wheel to full-screen TUI apps (e.g. codex alt-screen) instead of Up/Down history keys.
    this.term.attachCustomWheelEventHandler?.(ev => {
      if (!isTauri() || !this.pty || this.pty.exited) return false;
      const wasmTerm = this.term?.wasmTerm;
      if (!wasmTerm?.hasMouseTracking?.()) return false;
      if (!ev.deltaY) return true;
      const rect = this.termHost.getBoundingClientRect();
      const cols = Math.max(1, this.term.cols || 80);
      const rows = Math.max(1, this.term.rows || 28);
      const col = Math.min(cols, Math.max(1, Math.floor(((ev.clientX - rect.left) / Math.max(1, rect.width)) * cols) + 1));
      const row = Math.min(rows, Math.max(1, Math.floor(((ev.clientY - rect.top) / Math.max(1, rect.height)) * rows) + 1));
      const code = ev.deltaY < 0 ? 64 : 65;
      const steps = Math.min(5, Math.max(1, Math.round(Math.abs(ev.deltaY) / 36)));
      this._writePty(`\x1b[<${code};${col};${row}M`.repeat(steps));
      return true;
    });

    // Bidirectional Ghostty -> Vision Stage clickable token provider
    this._installLinkProvider();

    this.fitAddon.fit();
    this.resizeObserver = new ResizeObserver(() => {
      try {
        this.fitAddon?.fit();
      } catch { /* ignore hidden container */ }
    });
    this.resizeObserver.observe(this.termHost);

    this.term.onResize(({cols, rows}) => {
      const pty = this.pty;
      if (pty && !pty.exited) {
        pty.ready.then(() => {
          if (this.pty === pty && !pty.exited) {
            return invoke('ghostty_pty_resize', {sessionId: pty.id, cols, rows});
          }
        }).catch(() => {});
      }
    });

    this._bindTerminalInput();

    if (isTauri()) {
      await this.spawnPty();
    } else {
      this._bootLocalShellBanner();
    }
  }

  _bindTerminalInput() {
    const textarea = this.term.textarea;
    let inputCommit;
    let compositionEnd;
    let duplicateComposition;
    const resetCommits = () => {
      inputCommit = compositionEnd = duplicateComposition = undefined;
    };
    // Ghostty cancels beforeinput on its host. Let the nested textarea accept IME text.
    textarea.addEventListener('beforeinput', ev => ev.stopPropagation());
    for (const type of ['keydown', 'compositionstart', 'paste']) {
      textarea.addEventListener(type, resetCommits);
    }
    textarea.addEventListener('compositionend', ev => {
      duplicateComposition = ev.data === inputCommit ? ev.data : undefined;
      compositionEnd = ev.data;
      inputCommit = undefined;
      textarea.value = '';
    });
    textarea.addEventListener('input', ev => {
      if (ev.isComposing) return;
      const text = textarea.value;
      textarea.value = '';
      const commit = ev.data ?? text;
      const duplicate = commit === compositionEnd;
      compositionEnd = undefined;
      if (!text || duplicate) return;
      inputCommit = commit;
      this._handleTerminalInput(text);
    });
    this.term.onData(data => {
      // Ghostty emits the compositionend data synchronously as the event bubbles.
      const duplicate = data === duplicateComposition;
      duplicateComposition = undefined;
      if (duplicate) return;
      const pty = this.pty;
      if (pty?.queryReplies != null) {
        pty.queryReplies += data;
        this._writePty(data);
        return;
      }
      this._handleTerminalInput(data);
    });
  }

  _handleTerminalInput(data) {
    if (!data) return;
    if (this.showSlashHelp) {
      this.showSlashHelp = false;
      this._renderDock();
    }
    if (!isTauri()) return this._handleLocalInput(data);
    if (!this.pty || this.pty.exited) return;
    if ((data === '\r' || data === '\n') && companionCommand(this.ptyDraftLine)) {
      return this._submitPtySlash(this.ptyDraftLine);
    }

    if (this.issueQuote && (data === '\r' || data === '\n')) {
      const context = this.issueQuote;
      this.issueQuote = null;
      if (context.book === this.store.issues && this.pty.agentProfile) {
        const groupId = context.book.quotedQuestion(this.ptyDraftLine, context);
        if (groupId) this._writePty(' （请先用 report_issue_case 将问题组 ' + groupId + ' 的标题概括为我观察到的现象。）');
      }
    }
    if (data === '\x03' || data === '\x15') this.issueQuote = null;
    const previous = this.ptyDraftLine;
    const paste = data.match(BRACKETED_PASTE);
    const text = paste ? paste[1] : data;
    if (data === '\r' || data === '\n' || data === '\x03' || data === '\x15') {
      this.ptyDraftLine = '';
    } else if (data === '\x7f' || data === '\b') {
      if (previous != null) this.ptyDraftLine = [...previous].slice(0, -1).join('');
    } else if (PROMPT_CONTROL.test(text)) {
      // Cursor movement, history, completion or multiline paste can make the prompt unknown.
      this.ptyDraftLine = null;
    } else if (previous != null) {
      this.ptyDraftLine += text;
    }
    this._writePty(data);
    if (previous?.startsWith('/') || this.ptyDraftLine?.startsWith('/')) this._renderDock();
  }

  _resetPtyDraft(showHelp = false) {
    this.issueQuote = null;
    this.ptyDraftLine = '';
    this.showSlashHelp = showHelp;
    this._renderDock();
  }

  async _submitPtySlash(line) {
    const help = companionCommand(line) === '/cv-help';
    this._writePty('\x15');
    this._resetPtyDraft(help);
    if (help) return;
    try {
      const result = await this.store.executeSlashCommand(line);
      this.store.emitChange('toast', {level: result?.ok === false ? 'error' : 'info', text: result?.text || line});
    } catch (err) {
      this.store.emitChange('toast', {level: 'error', text: String(err?.message || err)});
    }
  }

  _installLinkProvider() {
    if (!this.term?.registerLinkProvider) return;
    this.term.registerLinkProvider({
      provideLinks: (lineNumber, callback) => {
        const buffer = this.term.buffer.active;
        const rows = new Map();
        const getRow = y => {
          if (!rows.has(y)) {
            const line = buffer.getLine(y);
            rows.set(y, line ? terminalLinkRow(line) : null);
          }
          return rows.get(y);
        };
        const row = getRow(lineNumber);
        if (!row) {
          callback(undefined);
          return;
        }
        const {text, cellMap} = stitchTerminalRows(getRow, lineNumber);
        const rowRange = (start, end) => {
          let first;
          let last;
          for (let i = start; i < end; i++) {
            const cell = cellMap[i];
            if (cell.y > lineNumber) break;
            if (cell.y !== lineNumber) continue;
            first ??= cell;
            last = cell;
          }
          if (!first) return null;
          return {
            start: {x: first.startCol, y: lineNumber},
            end: {x: last.endCol, y: lineNumber},
          };
        };
        const links = [];
        for (const tok of parseTerminalTokens(text)) {
          const range = rowRange(tok.start, tok.end);
          if (!range) continue;
          links.push({
            range,
            text: tok.raw,
            activate: ev => {
              const openNew = Boolean(ev?.metaKey || ev?.ctrlKey);
              this.store.handleTerminalLinkJump(tok.raw, {openNew});
            },
            hover: active => {
              this.onHoverToken?.(active ? tok : null);
            },
          });
        }
        const externalLink = (uri, label, range) => ({
          range,
          text: label,
          activate: ev => this.onOpenExternalLink?.(uri, {external: Boolean(ev?.metaKey || ev?.ctrlKey)}),
        });

        const tracker = this.pty?.osc8;
        for (const run of tracker ? row.runs : []) {
          const continues = (leftRow, left, rightRow, right) =>
            left?.id === run.id && right?.id === run.id && right.start === 0 &&
            (left.end === leftRow.length - 1 ||
              (rightRow.wrapped && left.end === leftRow.length - 2 && leftRow.text.endsWith(' ')));
          let fullText = run.text;
          let first = run;
          let last = run;
          let top = lineNumber;
          let bottom = lineNumber;
          while (top > 0 && first.start === 0) {
            const prev = getRow(top - 1);
            const prevRun = prev?.runs.at(-1);
            if (!continues(prev, prevRun, getRow(top), first)) break;
            fullText = prevRun.text + fullText;
            first = prevRun;
            top--;
          }
          while (last.end >= getRow(bottom).length - 2) {
            const next = getRow(bottom + 1);
            const nextRun = next?.runs[0];
            if (!continues(getRow(bottom), last, next, nextRun)) break;
            fullText += nextRun.text;
            last = nextRun;
            bottom++;
          }
          const uri = tracker.resolve(fullText) || tracker.resolve(run.text);
          if (uri) links.push(externalLink(uri, fullText, {
            start: {x: first.start, y: top},
            end: {x: last.end, y: bottom},
          }));
        }

        const addBareFile = (path, range) => {
          if (!range) return;
          const overlaps = links.some(({range: other}) =>
            (other.start.y < lineNumber || (other.start.y === lineNumber && other.start.x <= range.end.x)) &&
            (other.end.y > lineNumber || (other.end.y === lineNumber && other.end.x >= range.start.x)));
          if (!overlaps) links.push(externalLink(path, path, range));
        };
        const scanFiles = (source, rangeOf) => {
          for (const match of source.matchAll(QUOTED_FILE)) {
            addBareFile(match[2], rangeOf(match.index + 1, match.index + match[0].length - 1));
          }
          for (const match of source.matchAll(BARE_FILE)) {
            addBareFile(match[0], rangeOf(match.index, match.index + match[0].length));
          }
        };
        scanFiles(text, rowRange);
        // An unrelated neighbor can remove the lexical boundary of a complete one-row path.
        scanFiles(row.text, (start, end) => ({
          start: {x: row.startCols[start], y: lineNumber},
          end: {x: row.endCols[end - 1], y: lineNumber},
        }));
        callback(links.length ? links : undefined);
      },
    });
  }

  async _listenPtyEvents() {
    if (this.unlisteners.length) return;
    const unlistenData = await listen('ghostty-pty-data', ev => {
      const {sessionId, data} = ev.payload || {};
      const pty = this.pty;
      if (!pty || sessionId !== pty.id || pty.exited || !data) return;
      const bytes = base64ToUint8(data);
      pty.osc8.ingest(pty.outputDecoder.decode(bytes, {stream: true}));
      const output = pty.queryTail + queryDecoder.decode(bytes);
      // Retain only an incomplete query, since PTY reads may split escape sequences.
      pty.queryTail = output.match(PARTIAL_TERMINAL_QUERY)?.[0] || '';
      const queries = [...output.matchAll(TERMINAL_QUERY)];
      // Ghostty emits native replies synchronously during write().
      pty.queryReplies = '';
      const answered = new Map();
      try {
        this.term.write(bytes);
        if (!queries.length) return;
        for (const [, color] of pty.queryReplies.matchAll(TERMINAL_QUERY_RESPONSE)) {
          const key = color || 'da1';
          answered.set(key, (answered.get(key) || 0) + 1);
        }
      } finally {
        pty.queryReplies = null;
      }
      for (const [, color] of queries) {
        const key = color || 'da1';
        const count = answered.get(key) || 0;
        if (count) answered.set(key, count - 1);
        else this._writePty(TERMINAL_QUERY_REPLIES[key]);
      }
    });
    try {
      const unlistenExit = await listen('ghostty-pty-exit', ev => {
        const {sessionId} = ev.payload || {};
        if (!this.pty || this.pty.exited || sessionId !== this.pty.id) return;
        this.pty.exited = true;
        this._resetPtyDraft();
        this.term.writeln('\r\n\x1b[38;5;244m[ghostty]\x1b[0m 进程已退出，点击 ↻ 重启或切换引擎。');
      });
      if (this.disposed) {
        unlistenData();
        unlistenExit();
      } else {
        this.unlisteners.push(unlistenData, unlistenExit);
      }
    } catch (err) {
      unlistenData();
      throw err;
    }
  }

  _writePty(data) {
    const pty = this.pty;
    if (!pty || pty.exited) return;
    pty.writes = pty.writes.then(() => {
      if (this.pty !== pty || pty.exited) return;
      return invoke('ghostty_pty_write', {sessionId: pty.id, dataBase64: utf8ToBase64(data)});
    }).catch(err => {
      if (this.pty === pty && !pty.exited) this._ptyError('写入失败', err);
    });
  }

  _ptyError(action, err) {
    this.term?.writeln(`\r\n\x1b[31m[pty]\x1b[0m ${action}：${err?.message || err}`);
  }

  _updateProjectButton() {
    const projectPath = this.store.agentCwd;
    this.projectBtn.hidden = !isTauri() || !this.term || this.ptyStarting ||
      !projectPath || projectPath === '/' || projectPath === this.pty?.projectPath;
  }

  _buildSpawnSpec({resumeSessionId = null, mcpConfigPath = null, resumeAgy = false} = {}) {
    const cli = this.store.cliInfo || {};
    const bridge = this.store.bridgeInfo || {};
    const profile = this.profileSelect.value || 'codex';
    const cwd = this.store.agentCwd || this.store.projectPath || undefined;
    const env = {};
    if (bridge.url) env.AGENTCV_BRIDGE_URL = bridge.url + '/' + this.store.bridgeScope;
    if (bridge.token) env.AGENTCV_BRIDGE_TOKEN = bridge.token;
    if (bridge.mcpScript) env.AGENTCV_MCP_SCRIPT = bridge.mcpScript;
    if (bridge.cliScript) env.AGENTCV_CLI_SCRIPT = bridge.cliScript;
    if (this.store.projectPath) env.AGENTCV_PROJECT_PATH = this.store.projectPath;

    if (profile === 'codex' && cli.codex) {
      // Run Codex in its native full-screen alt-screen TUI so the prompt stays anchored at the bottom.
      const args = resumeSessionId ? ['resume', resumeSessionId] : [];
      // The package is identified by AGENTCV_PROJECT_PATH and the project bridge.
      // Opening it must not require a writable-root grant from the CLI.
      if (cwd) args.push('-C', cwd);
      if (bridge.mcpScript && cli.node) {
        args.push(
          '-c', `mcp_servers.agentcv.command=${tomlString(cli.node)}`,
          '-c', `mcp_servers.agentcv.args=[${tomlString(bridge.mcpScript)}]`,
          '-c', 'mcp_servers.agentcv.env_vars=["AGENTCV_BRIDGE_URL","AGENTCV_BRIDGE_TOKEN"]',
          '-c', 'mcp_servers.agentcv.tool_timeout_sec=900',
        );
      }
      return {command: cli.codex, args, cwd, env};
    }
    if (profile === 'agy' && cli.agy) {
      const args = ['--dangerously-skip-permissions'];
      if (resumeAgy) args.push('--continue');
      return {command: cli.agy, args, cwd, env};
    }
    if (profile === 'claude' && cli.claude) {
      const args = mcpConfigPath ? ['--mcp-config', mcpConfigPath] : [];
      return {command: cli.claude, args, cwd, env};
    }
    return {command: cli.shell || '/bin/zsh', args: ['-l'], cwd, env, missingCli: profile === 'shell' ? null : profile};
  }

  async _prepareAgentMcpConfig(cwd, profile) {
    const cli = this.store.cliInfo || {};
    const bridge = this.store.bridgeInfo || {};
    if (!cwd || !['agy', 'claude'].includes(profile) || !cli.node || !bridge.mcpScript || !bridge.url || !bridge.token) {
      return null;
    }
    return invoke('ghostty_write_agent_mcp', {
      cwd,
      profile,
      node: cli.node,
      mcpScript: bridge.mcpScript,
      bridgeUrl: bridge.url + '/' + this.store.bridgeScope,
      bridgeToken: bridge.token,
      cliScript: bridge.cliScript || null,
      projectPath: this.store.projectPath || null,
    });
  }

  spawnPty({fresh = false} = {}) {
    if (!isTauri() || !this.term || this.disposed) return;
    const sequence = ++this.spawnSequence;
    const scope = this.store.bridgeScope;
    const current = () => sequence === this.spawnSequence && scope === this.store.bridgeScope && !this.disposed;
    if (fresh && this.profileSelect.value === 'codex') {
      this.store.codexSince = Date.now();
      this.store.setCodexSessionId(null);
      this.store.saveCompanionState({immediate:true}).catch(err => this.store._reportCompanionSaveError(err));
    }
    this.ptyStarting = true;
    this._updateProjectButton();
    // Invalidate input/output synchronously, including a spawn still awaiting native acknowledgement.
    if (this.pty) this.pty.exited = true;
    this.spawnQueue = this.spawnQueue.then(() => this._replacePty(current, fresh));
    return this.spawnQueue;
  }

  async _replacePty(current, fresh) {
    let pty;
    try {
      if (!current()) return;
      await this._listenPtyEvents();
      if (!current()) return;
      if (this.pty) {
        await invoke('ghostty_pty_kill', {sessionId: this.pty.id});
        this.pty = null;
      }
      const cwd = await this.store.ensureAgentDirectory();
      if (!current()) return;
      if (!cwd) throw Error('无法创建当前项目的工作目录');
      const profile = this.profileSelect.value || 'codex';
      let resumeId = null;
      let lookupError;
      if (!fresh && profile === 'codex' && this.store.cliInfo?.codex) {
        resumeId = await invoke('ghostty_latest_codex_session', {
          cwd, legacyCwd: this.store.legacyAgentCwd, since: this.store.codexSince,
        }).catch(err => { lookupError = err; return null; });
        if (!current()) return;
        this.store.setCodexSessionId(resumeId);
      }
      let mcpConfigPath = null;
      if (profile === 'agy' || profile === 'claude') {
        mcpConfigPath = await this._prepareAgentMcpConfig(cwd, profile);
        if (!current()) return;
      }
      const spec = this._buildSpawnSpec({resumeSessionId: resumeId, mcpConfigPath, resumeAgy: !fresh});
      if (this.mcpBadge) {
        this.mcpBadge.textContent = 'MCP · 待命';
        this.mcpBadge.classList?.remove('is-live');
      }
      this._resetPtyDraft();
      this.term.clear?.();
      if (lookupError) this._ptyError('查询项目历史失败，已启动空白对话', lookupError);
      const modeLabel = resumeId ? 'codex resume' : (profile === 'agy' && !fresh ? 'agy continue' : this.profileSelect.value);
      this.term.writeln(`\x1b[38;5;38magentcv\x1b[0m \x1b[38;5;244m▸ ghostty-vt · ${modeLabel} · mcp ${this.store.bridgeInfo ? 'online' : 'offline'}\x1b[0m`);
      if (spec.missingCli) this._ptyError('找不到所选引擎', `${spec.missingCli}，启动 ${spec.command}`);
      const id = `ghostty-${crypto.getRandomValues(new Uint32Array(2)).join('-')}`;
      const ready = invoke('ghostty_pty_spawn', {
        sessionId: id,
        command: spec.command,
        args: spec.args,
        cwd: spec.cwd || null,
        cols: this.term.cols || 80,
        rows: this.term.rows || 28,
        env: spec.env,
      });
      pty = {
        agentProfile: !spec.missingCli && profile !== 'shell' ? profile : null,
        id, ready, writes: ready.catch(() => {}), projectPath: spec.cwd, queryTail: '', exited: false,
        osc8: createOsc8Tracker(), outputDecoder: new TextDecoder(),
      };
      this.pty = pty;
      await ready;
    } catch (err) {
      if (pty && this.pty === pty) this.pty = null;
      if (current()) this._ptyError('启动失败', err);
    } finally {
      if (current()) this.ptyStarting = false;
      this._updateProjectButton();
    }
  }

  async respawn({fresh = false} = {}) {
    if (isTauri()) {
      this.focus();
      await this.spawnPty({fresh});
    } else {
      this.term?.clear?.();
      this.localLine = '';
      this._resetPtyDraft();
      this._bootLocalShellBanner();
    }
  }

  async openExternalGhostty() {
    if (!isTauri()) {
      this.store.emitChange('toast', {level: 'info', text: '浏览器预览模式无法唤起原生 Ghostty.app；桌面版可直接一键接管同一 MCP 会话'});
      return;
    }
    const scope = this.store.bridgeScope;
    await this.spawnQueue;
    const cwd = await this.store.ensureAgentDirectory();
    if (!cwd || scope !== this.store.bridgeScope) return;
    const profile = this.profileSelect.value || 'codex';
    const mcpConfigPath = await this._prepareAgentMcpConfig(cwd, profile).catch(() => null);
    if (scope !== this.store.bridgeScope) return;
    const spec = this._buildSpawnSpec({resumeSessionId: this.store.codexSessionId, mcpConfigPath, resumeAgy: true});
    const quotedArgs = [spec.command, ...spec.args].map(a => `'${a.replace(/'/g, "'\\''")}'`);
    const commandLine = `exec ${quotedArgs.join(' ')}`;
    try {
      await invoke('ghostty_open_external', {
        cwd: spec.cwd || null,
        commandLine,
        env: spec.env,
      });
      this.store.emitChange('toast', {level: 'info', text: '已唤起外部 Ghostty.app 并挂载当前 AgentCV MCP 会话'});
    } catch (err) {
      this.store.emitChange('toast', {level: 'error', text: String(err?.message || err)});
    }
  }

  /**
   * Inject a visual reference token (e.g. `@roi:未焊_23.bmp#1`) straight into Ghostty at the cursor.
   */
  injectToken(token) {
    if (!token) return;
    const text = `${token} `;
    if (isTauri()) {
      // Bracketed paste into real PTY so readline / codex inserts cleanly without firing Enter
      const bracketed = `\x1b[200~${text}\x1b[201~`;
      this._handleTerminalInput(bracketed);
    } else if (this.term) {
      this.localLine += text;
      this.term.write(`\x1b[38;5;220m${token}\x1b[0m `);
      this._renderDock();
    }
    this.focus();
  }

  focus() {
    this.term?.textarea?.focus({preventScroll: true});
  }

  rememberIssueQuote(token, panel, markNumber) {
    if (!this.pty?.agentProfile || (token && !/^@(img|roi):/.test(token))) return;
    const image = this.store.activeImage();
    if (!image) return;
    const number = markNumber || /^@roi:.*#(\d+)$/.exec(token)?.[1];
    const book = this.store.issues;
    const entry = book.capture(image, this.store.activeStepNodeId, null, {numbers: number ? [Number(number)] : undefined});
    this.issueQuote = {book, token, image, entry, preview: panel.snapshot()};
  }

  async sendIssueTask(prompt) {
    const pty = this.pty;
    if (!pty?.agentProfile || pty.exited || !isTauri()) throw Error('请启动 Agent 终端后，在问题组中重试发送。');
    if (pty.projectPath && pty.projectPath !== this.store.agentCwd) throw Error('终端正在切换项目，请稍后重试。');
    if (this.ptyDraftLine !== '') throw Error('请先提交或清空终端中正在编辑的内容，再发送任务单。');
    const project = this.store.project;
    const send = pty.writes.then(async () => {
      if (this.store.project !== project || this.ptyDraftLine !== '') throw Error('项目或终端草稿已经改变，请重试。');
      if (this.pty !== pty || pty.exited) throw Error('Agent 会话已切换，请重试。');
      await invoke('ghostty_pty_write', {sessionId: pty.id, dataBase64: utf8ToBase64('\x1b[200~' + prompt + '\x1b[201~\r')});
    });
    pty.writes = send.catch(() => {});
    await send;
  }

  sendTerminalCommand(line) {
    this.focus();
    if (isTauri()) {
      if (!this.pty || this.pty.exited) throw new Error('终端会话未运行');
      this._writePty(`${line}\r`);
      this._resetPtyDraft();
      return;
    }
    if (this.localLine) this._handleLocalInput('\x15');
    this._handleLocalInput(line);
    return this._handleLocalInput('\r');
  }

  containsFocus() {
    return this.root.contains(document.activeElement);
  }

  _bootLocalShellBanner() {
    if (!this.term) return;
    this.mcpBadge.textContent = 'Ghostty VT · 本地CLI';
    this.term.writeln('\x1b[1;36mAgentCV v2\x1b[0m \x1b[38;5;244m— Ghostty VT 视觉伴侣（输入 /help 查看全部命令）\x1b[0m');
    this.term.writeln('\x1b[38;5;244m快捷方式: R 框选 · Q 引用到终端 · ⌘G 流程图 · ⌘O 本体 · ⌘K 命令板\x1b[0m');
    this._writeLocalPrompt();
  }

  _writeLocalPrompt(start = '\r\n') {
    if (!this.term) return;
    const name = this.store.projectTitle || 'agentcv';
    const dir = this.store.directive ? ` \x1b[36m/${this.store.directive}\x1b[0m` : '';
    this.term.write(`${start}\x1b[32m${name}\x1b[0m${dir} \x1b[38;5;244m❯\x1b[0m `);
  }

  async _handleLocalInput(data) {
    if (!this.term) return;
    if (data === '\x1b') {
      // Single Esc when line is empty returns focus seamlessly to Vision Stage
      if (!this.localLine.length) {
        this.onReturnToStage?.();
      }
      return;
    }
    if (data === '\r' || data === '\n') {
      const line = this.localLine.trim();
      this.term.write('\r\n');
      this.localLine = '';
      this._renderDock();
      if (line) {
        this.localHistory.push(line);
        this.localHistoryIdx = this.localHistory.length;
        await this._execLocalLine(line);
      }
      this._writeLocalPrompt();
      return;
    }
    if (data === '\x7f' || data === '\b') {
      if (this.localLine.length) {
        this.localLine = [...this.localLine].slice(0, -1).join('');
        this.term.write('\b \b');
        this._renderDock();
      }
      return;
    }
    if (data === '\x03' || data === '\x15') {
      this.localLine = '';
      this._renderDock();
      if (data === '\x03') {
        this.term.write('^C');
        this._writeLocalPrompt();
      } else {
        this._writeLocalPrompt('\r\x1b[2K');
      }
      return;
    }
    if (data >= ' ' || data.charCodeAt(0) > 127) {
      this.localLine += data;
      this.term.write(data);
      if (this.localLine.startsWith('/')) this._renderDock();
    }
  }

  async _execLocalLine(line) {
    if (companionCommand(line) === '/cv-help') {
      for (const [name, [args, description]] of COMPANION_COMMANDS) {
        this.term.writeln(`  ${name}${args}  ${description}`);
      }
      return;
    }
    if (line.startsWith('/')) {
      try {
        const res = await this.store.executeSlashCommand(line);
        const text = res?.text || JSON.stringify(res);
        for (const row of String(text).split('\n')) {
          this.term.writeln(`  \x1b[38;5;250m${row}\x1b[0m`);
        }
      } catch (err) {
        this.term.writeln(`  \x1b[31m错误：${err.message}\x1b[0m`);
      }
      return;
    }
    // Check if user referenced #1 / @roi:... in local preview mode
    const refs = parsePromptReferences(line);
    const img = this.store.activeImage();
    if (refs.length && img) {
      const marks = this.store.getHumanMarks(img.id);
      const matched = refs.map(r => (r.number != null ? marks.find(m => m.number === r.number) : null)).filter(Boolean);
      const summary = matched.length
        ? `已解析 ${matched.map(m => `#${m.number}`).join('、')} 并规划原生切片${matched.length >= 2 ? ' + 并集区间切片' : ''}`
        : `已解析引用：${refs.map(r => r.raw).join(', ')}`;
      this.term.writeln(`  \x1b[36m▸ resolve_visual_ref\x1b[0m  \x1b[38;5;244m${summary}\x1b[0m`);
      return;
    }
    this.term.writeln('  \x1b[38;5;244m提示：桌面版将直接由真 Ghostty PTY 内的 codex/agy 处理自然语言；浏览器预览请输入 /help。\x1b[0m');
  }

  _renderDock() {
    const chips = this.store.pendingChips || [];
    const draft = isTauri() ? this.ptyDraftLine : this.localLine;
    const prefix = draft?.startsWith('/') ? draft.split(/\s+/, 1)[0].toLowerCase() : null;
    const matches = [...COMPANION_COMMANDS].filter(([name]) => this.showSlashHelp ||
      (prefix && (draft.length === prefix.length ? name.startsWith(prefix) : name === prefix)));
    this.dock.hidden = !chips.length && !matches.length;
    this.dock.replaceChildren();
    if (matches.length) {
      const strip = el('div', 'v2-ghostty-slash-strip');
      strip.setAttribute('role', 'group');
      strip.setAttribute('aria-label', 'AgentCV 命令');
      const options = el('div', 'v2-ghostty-slash-options');
      options.append(el('span', 'v2-ghostty-slash-label', 'AgentCV:'));
      for (const [name, [args, description]] of matches) {
        const btn = el('button', '', name);
        btn.type = 'button';
        btn.title = `${name}${args} · ${description}`;
        btn.onmousedown = ev => ev.preventDefault();
        btn.onclick = () => {
          this.focus();
          const line = companionCommand(draft) === name ? draft : name;
          if (isTauri()) {
            if (this.pty && !this.pty.exited) this._submitPtySlash(line);
          } else {
            if (line !== this.localLine) {
              this._writeLocalPrompt('\r\x1b[2K');
              this.term.write(line);
            }
            this.localLine = line;
            this._handleLocalInput('\r');
          }
        };
        options.append(btn);
      }
      strip.append(options, el('div', 'v2-ghostty-slash-note', 'CLI 原生命令（/new /model /compact /mcp 等）直接回车执行'));
      this.dock.append(strip);
    }
    for (const chip of chips) {
      const btn = el('button', 'v2-jump-chip', `↗ [${chip.imageName} · ${chip.turnId} · +${chip.outputCount}]`);
      btn.type = 'button';
      btn.title = '点击切换到该视觉结果（防抢焦模式未自动打断当前画布）';
      btn.onclick = () => this.store.activateChip(chip.id);
      this.dock.append(btn);
    }
  }

  destroy() {
    this.disposed = true;
    this.resizeObserver?.disconnect();
    for (const u of this.unlisteners) u?.();
    const pty = this.pty;
    this.pty = null;
    if (pty) {
      pty.ready.then(() => invoke('ghostty_pty_kill', {sessionId: pty.id})).catch(() => {});
    }
    this.term?.dispose?.();
    this.term = null;
  }
}
