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

const COMPANION_COMMANDS = new Map([
  ['/open', [' [路径]', '打开 .agentcv 项目']],
  ['/new-project', [' [名称]', '新建空白视觉项目']],
  ['/save', ['', '保存当前工作区']],
  ['/run', ['', '单件试算']],
  ['/batch', ['', '全图集回归实算']],
  ['/graph', ['', '打开方案流程图 (⌘G)']],
  ['/ontology', ['', '打开项目本体 (⌘O)']],
  ['/matrix', ['', '打开样本矩阵 (⌘4)']],
  ['/history', ['', '打开验收账本 (⌘5)']],
  ['/gc', ['', '清理孤儿资产并压缩工作区']],
  ['/define', ['', '切换到定义语境']],
  ['/implement', ['', '切换到实现语境']],
  ['/verify', ['', '切换到验证语境']],
  ['/pin', ['', '锁定视口']],
  ['/unpin', ['', '解锁视口']],
  ['/focus', [' <token>', '跳转到图像、ROI 或对照']],
  ['/cv-help', ['', '显示 AgentCV 命令速查']],
]);

const PROMPT_CONTROL = /[\x00-\x1f\x7f]/;
const BRACKETED_PASTE = /^\x1b\[200~([\s\S]*)\x1b\[201~$/;

function companionCommand(line) {
  if (!line?.startsWith('/') || PROMPT_CONTROL.test(line)) return null;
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

export class GhosttyPane {
  constructor({store, onHoverToken, onFlipSplit, onReturnToStage}) {
    this.store = store;
    this.onHoverToken = onHoverToken;
    this.onFlipSplit = onFlipSplit;
    this.onReturnToStage = onReturnToStage;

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
    this.restartBtn.onclick = () => this.respawn();

    this.projectBtn = el('button', 'v2-ghostty-btn', 'cd 项目');
    this.projectBtn.type = 'button';
    this.projectBtn.title = '在当前项目目录中重启终端会话';
    this.projectBtn.hidden = true;
    this.projectBtn.onclick = () => this.respawn();

    rightHead.append(this.projectBtn, this.popoutBtn, this.flipBtn, this.restartBtn);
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
    this.disposed = false;
    this.localLine = '';
    this.localHistory = [];
    this.localHistoryIdx = -1;
    this.unlisteners = [];

    this.profileSelect.onchange = () => this.respawn();
    this._bindStore();
  }

  _bindStore() {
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
    this.store.addEventListener('project-loaded', e => {
      this._updateProjectButton();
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
        const line = this.term.buffer.active.getLine(lineNumber);
        if (!line) {
          callback(undefined);
          return;
        }
        // Ghostty-web uses zero-based cell coordinates, including wide CJK cells.
        let text = '';
        const startCols = [];
        const endCols = [];
        for (let col = 0; col < line.length; col++) {
          const cell = line.getCell(col);
          const width = cell.getWidth();
          if (width === 0) continue;
          const chars = cell.getChars() || ' ';
          text += chars;
          for (let i = 0; i < chars.length; i++) {
            startCols.push(col);
            endCols.push(col + width - 1);
          }
        }
        const found = parseTerminalTokens(text);
        if (!found.length) {
          callback(undefined);
          return;
        }
        const links = found.map(tok => ({
          range: {
            start: {x: startCols[tok.start], y: lineNumber},
            end: {x: endCols[tok.end - 1], y: lineNumber},
          },
          text: tok.raw,
          activate: ev => {
            const openNew = Boolean(ev?.metaKey || ev?.ctrlKey);
            this.store.handleTerminalLinkJump(tok.raw, {openNew});
          },
          hover: active => {
            this.onHoverToken?.(active ? tok : null);
          },
        }));
        callback(links);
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
        if (!this.pty || sessionId !== this.pty.id) return;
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
    const projectPath = this.store.projectPath;
    this.projectBtn.hidden = !isTauri() || !this.term || this.ptyStarting ||
      !projectPath || projectPath === '/' || projectPath === this.pty?.projectPath;
  }

  _buildSpawnSpec() {
    const cli = this.store.cliInfo || {};
    const bridge = this.store.bridgeInfo || {};
    const profile = this.profileSelect.value || 'codex';
    const cwd = this.store.projectPath === '/' ? undefined : this.store.projectPath || undefined;
    const env = {};
    if (bridge.url) env.AGENTCV_BRIDGE_URL = bridge.url;
    if (bridge.token) env.AGENTCV_BRIDGE_TOKEN = bridge.token;
    if (bridge.mcpScript) env.AGENTCV_MCP_SCRIPT = bridge.mcpScript;
    if (bridge.cliScript) env.AGENTCV_CLI_SCRIPT = bridge.cliScript;
    if (cwd) env.AGENTCV_PROJECT_PATH = cwd;

    if (profile === 'codex' && cli.codex) {
      // Run Codex in its native full-screen alt-screen TUI so the prompt stays anchored at the bottom.
      const args = [];
      if (cwd) args.push('-C', cwd);
      if (bridge.mcpScript && cli.node) {
        args.push(
          '-c', `mcp_servers.agentcv.command=${tomlString(cli.node)}`,
          '-c', `mcp_servers.agentcv.args=[${tomlString(bridge.mcpScript)}]`,
          '-c', 'mcp_servers.agentcv.env_vars=["AGENTCV_BRIDGE_URL","AGENTCV_BRIDGE_TOKEN"]',
        );
      }
      return {command: cli.codex, args, cwd, env};
    }
    if (profile === 'agy' && cli.agy) {
      return {command: cli.agy, args: [], cwd, env};
    }
    if (profile === 'claude' && cli.claude) {
      return {command: cli.claude, args: [], cwd, env};
    }
    return {command: cli.shell || '/bin/zsh', args: ['-l'], cwd, env, missingCli: profile === 'shell' ? null : profile};
  }

  async spawnPty() {
    if (!isTauri() || !this.term || this.ptyStarting || this.disposed) return;
    this.ptyStarting = true;
    this._updateProjectButton();
    let pty;
    try {
      await this._listenPtyEvents();
      if (this.disposed) return;
      const spec = this._buildSpawnSpec();
      if (this.pty) {
        await invoke('ghostty_pty_kill', {sessionId: this.pty.id});
        this.pty = null;
      }
      if (this.disposed) return;
      this._resetPtyDraft();
      this.term.clear?.();
      this.term.writeln(`\x1b[38;5;38magentcv\x1b[0m \x1b[38;5;244m▸ ghostty-vt · ${this.profileSelect.value} · mcp ${this.store.bridgeInfo ? 'online' : 'offline'}\x1b[0m`);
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
      pty = {id, ready, writes: ready.catch(() => {}), projectPath: spec.cwd, queryTail: '', exited: false};
      this.pty = pty;
      await ready;
    } catch (err) {
      if (pty && this.pty === pty) this.pty = null;
      if (!this.disposed) this._ptyError('启动失败', err);
    } finally {
      this.ptyStarting = false;
      this._updateProjectButton();
    }
  }

  async respawn() {
    if (isTauri()) {
      this.focus();
      await this.spawnPty();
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
    const spec = this._buildSpawnSpec();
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
      strip.append(options, el('div', 'v2-ghostty-slash-note', 'Codex 原生命令（/model /compact /mcp /new 等）直接回车执行'));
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
