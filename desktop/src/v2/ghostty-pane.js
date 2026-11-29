/**
 * AgentCV v2 True Ghostty Terminal Pane.
 *
 * - Powered by `ghostty-web` (Ghostty's real Zig `libghostty-vt` compiled to WASM + CanvasRenderer).
 * - In Tauri desktop mode: attached to a real POSIX PTY (`ghostty_pty.rs`) running `codex` / `agy` / `claude` / `zsh`
 *   with AgentCV's local loopback MCP bridge (`agentcv-mcp.mjs`) auto-wired, plus 1-click pop-out to external `/Applications/Ghostty.app`.
 * - In Browser/QA preview mode: runs the exact same real `ghostty-web` WASM terminal with an interactive local ANSI CLI
 *   executing `/new`, `/open`, `/save`, `/run`, `/graph`, `/ontology`, `/matrix`, `/history`, `/focus`, and visual co-annotation demos.
 * - Bidirectional Visual <-> Ghostty links:
 *     Stage -> Ghostty: `injectToken()` pastes `@roi:未焊_23#1` via bracketed paste straight into PTY.
 *     Ghostty -> Stage: Custom `ILinkProvider` turns `[img:...]`, `[roi:...]`, `[overlay:...]`, `[diff:a|b]`, `[node:...]`
 *                       into hover-preview + click-jump links.
 */

import {init as initGhostty, Terminal as GhosttyTerminal, FitAddon} from 'ghostty-web';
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

    rightHead.append(this.popoutBtn, this.flipBtn, this.restartBtn);
    this.header.append(leftHead, rightHead);

    // Real Ghostty WASM canvas host
    this.termHost = el('div', 'v2-ghostty-host');

    // Zero-height bottom dock (ONLY appears when an Anti-Hijack jump chip or approval awaits)
    this.dock = el('div', 'v2-ghostty-dock');
    this.dock.hidden = true;

    this.root.append(this.header, this.termHost, this.dock);

    this.term = null;
    this.fitAddon = null;
    this.sessionId = `ghostty-${Date.now()}`;
    this.ptyRunning = false;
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
      if (!this.ptyRunning && this.term) {
        const title = e.detail?.title || this.store.projectTitle;
        const count = e.detail?.imageCount ?? 0;
        this.term.writeln(`\r\n\x1b[38;5;244m[stage]\x1b[0m 已载入 \x1b[1m${title}\x1b[0m（${count} 张图像）`);
        this._writeLocalPrompt();
      }
    });
  }

  async mount() {
    await initGhostty();
    this.term = new GhosttyTerminal({
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, Monaco, "PingFang SC", monospace',
      fontSize: 13,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 6000,
      theme: GHOSTTY_INDUSTRIAL_THEME,
    });
    this.fitAddon = new FitAddon();
    this.term.loadAddon(this.fitAddon);
    this.term.open(this.termHost);

    // Let global workbench shortcuts (⌘K, ⌘G, ⌘O, ⌘J, ⌘1-5, ⌘B, ⌘S) bubble cleanly to app-v2
    this.term.attachCustomKeyEventHandler?.(ev => {
      if ((ev.metaKey || ev.ctrlKey) && ['k', 'g', 'o', 'j', 'b', 's', '1', '2', '3', '4', '5'].includes(ev.key.toLowerCase())) {
        return false;
      }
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
      if (this.ptyRunning && isTauri()) {
        invoke('ghostty_pty_resize', {sessionId: this.sessionId, cols, rows}).catch(() => {});
      }
    });

    this.term.onData(data => {
      if (this.ptyRunning && isTauri()) {
        invoke('ghostty_pty_write', {sessionId: this.sessionId, dataBase64: utf8ToBase64(data)}).catch(() => {});
      } else {
        this._handleLocalInput(data);
      }
    });

    if (isTauri()) {
      await this._listenPtyEvents();
      await this.spawnPty();
    } else {
      this._bootLocalShellBanner();
    }
  }

  _installLinkProvider() {
    if (!this.term?.registerLinkProvider) return;
    this.term.registerLinkProvider({
      provideLinks: (lineNumber, callback) => {
        const lineObj = this.term.buffer?.active?.getLine?.(lineNumber - 1);
        const text = lineObj?.translateToString?.(true) || '';
        const found = parseTerminalTokens(text);
        if (!found.length) {
          callback(undefined);
          return;
        }
        const links = found.map(tok => ({
          range: {
            start: {x: tok.start + 1, y: lineNumber},
            end: {x: tok.end, y: lineNumber},
          },
          text: tok.raw,
          activate: ev => {
            const openNew = Boolean(ev?.metaKey || ev?.ctrlKey);
            this.store.handleTerminalLinkJump(tok.raw, {openNew});
          },
          hover: () => {
            this.onHoverToken?.(tok);
          },
          leave: () => {
            this.onHoverToken?.(null);
          },
        }));
        callback(links);
      },
    });
  }

  async _listenPtyEvents() {
    const u1 = await listen('ghostty-pty-data', ev => {
      const {sessionId, data} = ev.payload || {};
      if (sessionId !== this.sessionId || !data || !this.term) return;
      this.term.write(base64ToUint8(data));
    });
    const u2 = await listen('ghostty-pty-exit', ev => {
      const {sessionId} = ev.payload || {};
      if (sessionId !== this.sessionId) return;
      this.ptyRunning = false;
      this.term?.writeln('\r\n\x1b[38;5;244m[ghostty]\x1b[0m 进程已退出，点击 ↻ 重启或切换引擎。');
    });
    this.unlisteners.push(u1, u2);
  }

  _buildSpawnSpec() {
    const cli = this.store.cliInfo || {};
    const bridge = this.store.bridgeInfo || {};
    const profile = this.profileSelect.value || 'codex';
    const cwd = this.store.projectPath || undefined;
    const env = {};
    if (bridge.url) env.AGENTCV_BRIDGE_URL = bridge.url;
    if (bridge.token) env.AGENTCV_BRIDGE_TOKEN = bridge.token;
    if (bridge.mcpScript) env.AGENTCV_MCP_SCRIPT = bridge.mcpScript;
    if (bridge.cliScript) env.AGENTCV_CLI_SCRIPT = bridge.cliScript;

    if (profile === 'codex' && cli.codex) {
      const args = [];
      if (bridge.mcpScript && cli.node) {
        args.push(
          '-c', `mcp_servers.agentcv.command="${cli.node}"`,
          '-c', `mcp_servers.agentcv.args=["${bridge.mcpScript}"]`,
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
    return {command: cli.shell || '/bin/zsh', args: ['-l'], cwd, env};
  }

  async spawnPty() {
    if (!isTauri() || !this.term) return;
    const spec = this._buildSpawnSpec();
    try {
      await invoke('ghostty_pty_kill', {sessionId: this.sessionId}).catch(() => {});
      this.sessionId = `ghostty-${Date.now()}`;
      this.term.clear?.();
      this.term.writeln(`\x1b[38;5;38magentcv\x1b[0m \x1b[38;5;244m▸ ghostty-vt · ${this.profileSelect.value} · mcp ${this.store.bridgeInfo ? 'online' : 'offline'}\x1b[0m`);
      await invoke('ghostty_pty_spawn', {
        sessionId: this.sessionId,
        command: spec.command,
        args: spec.args,
        cwd: spec.cwd || null,
        cols: this.term.cols || 80,
        rows: this.term.rows || 28,
        env: spec.env,
      });
      this.ptyRunning = true;
    } catch (err) {
      this.ptyRunning = false;
      this.term.writeln(`\x1b[31m[pty]\x1b[0m ${err?.message || err}`);
      this._bootLocalShellBanner();
    }
  }

  async respawn() {
    if (isTauri()) {
      await this.spawnPty();
    } else {
      this.term?.clear?.();
      this._bootLocalShellBanner();
    }
  }

  async openExternalGhostty() {
    if (!isTauri()) {
      this.store.emitChange('toast', {level: 'info', text: '浏览器预览模式无法唤起原生 Ghostty.app；桌面版可直接一键接管同一 MCP 会话'});
      return;
    }
    const spec = this._buildSpawnSpec();
    const quotedArgs = (spec.args || []).map(a => `'${String(a).replace(/'/g, "'\\''")}'`).join(' ');
    const commandLine = `exec '${spec.command}' ${quotedArgs}`.trim();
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
    if (this.ptyRunning && isTauri()) {
      // Bracketed paste into real PTY so readline / codex inserts cleanly without firing Enter
      const bracketed = `\x1b[200~${text}\x1b[201~`;
      invoke('ghostty_pty_write', {sessionId: this.sessionId, dataBase64: utf8ToBase64(bracketed)}).catch(() => {});
    } else if (this.term) {
      this.localLine += text;
      this.term.write(`\x1b[38;5;220m${token}\x1b[0m `);
    }
    this.focus();
  }

  focus() {
    this.term?.focus?.();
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

  _writeLocalPrompt() {
    if (!this.term) return;
    const name = this.store.projectTitle || 'agentcv';
    const dir = this.store.directive ? ` \x1b[36m/${this.store.directive}\x1b[0m` : '';
    this.term.write(`\r\n\x1b[32m${name}\x1b[0m${dir} \x1b[38;5;244m❯\x1b[0m `);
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
    if (data === '\r') {
      const line = this.localLine.trim();
      this.term.write('\r\n');
      this.localLine = '';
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
        this.localLine = this.localLine.slice(0, -1);
        this.term.write('\b \b');
      }
      return;
    }
    if (data === '\x03') {
      this.localLine = '';
      this.term.write('^C');
      this._writeLocalPrompt();
      return;
    }
    if (data >= ' ' || data.charCodeAt(0) > 127) {
      this.localLine += data;
      this.term.write(data);
    }
  }

  async _execLocalLine(line) {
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
    this.dock.hidden = !chips.length;
    if (!chips.length) return;
    this.dock.replaceChildren();
    for (const chip of chips) {
      const btn = el('button', 'v2-jump-chip', `↗ [${chip.imageName} · ${chip.turnId} · +${chip.outputCount}]`);
      btn.type = 'button';
      btn.title = '点击切换到该视觉结果（防抢焦模式未自动打断当前画布）';
      btn.onclick = () => this.store.activateChip(chip.id);
      this.dock.append(btn);
    }
  }

  destroy() {
    this.resizeObserver?.disconnect();
    for (const u of this.unlisteners) u?.();
    if (this.ptyRunning && isTauri()) {
      invoke('ghostty_pty_kill', {sessionId: this.sessionId}).catch(() => {});
    }
    this.term?.dispose?.();
  }
}
