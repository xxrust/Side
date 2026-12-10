import {STATE_META, WORKPIECE_OUTCOME_META, CONDITION_REASON_LABELS, TELEMETRY_TABLES_SCHEMA, lintFactoryBundle} from './bundle-contract.js';
import {evaluateSample, formatLimitSpec, runWhatIfReplay, buildTelemetryRows, computeParamOverridesKey} from './evaluation-engine.js';
import {computeSpcMetrics, runMsaStudy, evaluateReleaseGate, buildSpcChartSvg} from './quality-engine.js';
import {TouchKeypadSheet} from './touch-keypad.js';
import {WysiwygCanvas} from './wysiwyg-canvas.js';
import {nativeFactoryBridge} from './native-bridge.js';
import {resultGeometryPoints} from '../result-geometry.js';
import {checkMeasurementEvidence, measurementDefinitionValid, measurementOverlays} from '../measurement-evidence.js';

const MACHINE_STATE_META = {
  INIT: {label: '初始化', tone: 'neutral'},
  READY: {label: '就绪 READY', tone: 'ready'},
  AUTO_RUN: {label: '自动运行 AUTO', tone: 'run'},
  PAUSED: {label: '暂停 PAUSED', tone: 'warn'},
  OFFLINE_TEST: {label: '离线回测 OFFLINE', tone: 'warn'},
  MAINTENANCE: {label: '维护态 MAINT', tone: 'maint'},
  FAULT: {label: '故障联锁 FAULT', tone: 'fault'},
};

const ROLE_LABELS = {
  operator: '操作员',
  engineer: '工艺工程师',
  admin: '管理员',
};

const el = (tag, cls = '', text = '') => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== '' && text != null) n.textContent = String(text);
  return n;
};

const isNum = v => typeof v === 'number' && Number.isFinite(v);

const OUTCOME_META = {
  OK: {label: 'OK · 合格', badge: 'OK', tone: 'ok'},
  NG: {label: 'NG · 不良', badge: 'NG', tone: 'ng'},
  FAULT: {label: 'FAULT · 执行故障', badge: 'FAULT', tone: 'fault'},
};

const AIAG_META = {
  PASS: {label: 'AIAG 合格 (<10%)', tone: 'ok'},
  MARGINAL: {label: 'AIAG 边缘 (10~30%)', tone: 'warn'},
  FAIL: {label: 'AIAG 不合格 (>30%)', tone: 'ng'},
};

function buildReplayPool(bundle) {
  const base = (bundle.goldenSamples || []).map((s, idx) => ({...s, isGolden: true, poolIndex: idx}));
  if (base.length !== 1) return base;
  const ref = base[0];
  const lastWpId = Array.isArray(ref.workpieces) && ref.workpieces.length ? ref.workpieces.at(-1).instanceId : null;
  const shiftValuesMap = (map, shift, targetWpId = null) => {
    const out = {};
    for (const [cid, list] of Object.entries(map || {})) {
      out[cid] = list.map((item, idx) => {
        if (cid.startsWith('gate_') || !Number.isFinite(item.value)) return {...item};
        const grp = targetWpId || item.workpieceId || item.group;
        const isTarget = lastWpId ? grp === lastWpId : idx === list.length - 1;
        const delta = isTarget ? shift : shift * 0.35;
        return {...item, value: Number((item.value + delta).toFixed(2))};
      });
    }
    return out;
  };
  const makeVariant = (suffix, label, shift, faultHint = null) => {
    const valuesByCheck = shiftValuesMap(ref.valuesByCheck, shift);
    const workpieces = Array.isArray(ref.workpieces)
      ? ref.workpieces.map(wp => ({
          ...wp,
          valuesByCheck: wp.empty || wp.fault || wp.instanceCondition?.evaluable === false
            ? wp.valuesByCheck
            : shiftValuesMap(wp.valuesByCheck, shift, wp.instanceId),
        }))
      : undefined;
    return {
      ...ref,
      id: `${ref.id}-${suffix}`,
      baseSampleId: ref.id,
      name: `${ref.name} [${label}]`,
      lotId: 'REPLAY-24H',
      workpieceSn: `LOT-${suffix.toUpperCase()}`,
      isGolden: false,
      faultHint,
      valuesByCheck,
      ...(workpieces ? {workpieces} : {}),
    };
  };
  return [
    ref,
    makeVariant('drift-hi', '历史样本 · 偏移偏高', +12.5),
    makeVariant('drift-lo', '历史样本 · 临界偏低', -10.8),
    makeVariant('padc-weak', '历史样本 · 特征弱对比', +2.1, 'padc_not_found'),
    makeVariant('stable-02', '历史样本 · 稳定良件', -1.4),
  ];
}

function categoryTone(category) {
  if (!category) return 'neutral';
  if (category.quality === 'good') return 'ok';
  if (category.quality === 'bad') return 'ng';
  if (category.quality === 'undetermined') return 'not_found';
  if (category.quality === 'fault') return 'fault';
  return 'neutral';
}

function isGrayThresholdParam(t) {
  if (!t) return false;
  const k = String(t.key || '');
  if (/contrast|offset|delta|ridge|grad|gradient|slope|frac|ratio|area|tol/i.test(k)) return false;
  if (t.unit && t.unit !== 'gray') return false;
  return t.unit === 'gray' || /(rim_gray_level|seedLevel|gray|thresh|level)/i.test(k);
}

function computeSampleVisualDiff(baseline, live) {
  const bOvs = Array.isArray(baseline?.overlays) ? baseline.overlays : [];
  const lOvs = Array.isArray(live?.overlays) ? live.overlays : [];
  const bById = new Map(bOvs.map(o => [o.id, o]));
  const xy = pt => (Array.isArray(pt) ? {x: pt[0], y: pt[1]} : {x: pt?.x, y: pt?.y});
  let maxShiftPx = 0;
  for (const lo of lOvs) {
    const bo = bById.get(lo.id);
    if (!bo) continue;
    const lp = lo.geometry?.points || [];
    const bp = bo.geometry?.points || [];
    const n = Math.min(lp.length, bp.length);
    if (!n) continue;
    const step = Math.max(1, Math.floor(n / 60));
    for (let i = 0; i < n; i += step) {
      const a = xy(lp[i]), b = xy(bp[i]);
      if (Number.isFinite(a.x) && Number.isFinite(b.x) && Number.isFinite(a.y) && Number.isFinite(b.y)) {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > maxShiftPx) maxShiftPx = d;
      }
    }
  }
  let changedValueCount = 0;
  const bVals = baseline?.valuesByCheck || {};
  const lVals = live?.valuesByCheck || {};
  for (const cid of new Set([...Object.keys(bVals), ...Object.keys(lVals)])) {
    const bl = Array.isArray(bVals[cid]) ? bVals[cid] : [];
    const ll = Array.isArray(lVals[cid]) ? lVals[cid] : [];
    const bInst = new Map(bl.map(x => [x.instanceId, x]));
    for (const li of ll) {
      const bi = bInst.get(li.instanceId);
      if (!bi || bi.status !== li.status) { changedValueCount++; continue; }
      if (typeof bi.value === 'number' && typeof li.value === 'number' && Math.abs(bi.value - li.value) > 1e-3) {
        changedValueCount++;
      }
    }
  }
  const wpCountBefore = Array.isArray(baseline?.workpieces) ? baseline.workpieces.length : 0;
  const wpCountAfter = Array.isArray(live?.workpieces) ? live.workpieces.length : 0;
  return {
    maxShiftPx: Number(maxShiftPx.toFixed(2)),
    changedValueCount,
    overlayCountBefore: bOvs.length,
    overlayCountAfter: lOvs.length,
    wpCountBefore,
    wpCountAfter,
  };
}

export class FactoryRuntimeHmi {
  constructor(mountEl, {bundle, station = {}, initialTab = 'monitor', onBackToStudio = null, onPreviewParams = null} = {}) {
    this.mountEl = mountEl;
    this.bundle = bundle;
    this.station = {
      plantId: station.plantId || 'PLANT-01',
      lineId: station.lineId || 'LINE-A',
      stationId: station.stationId || 'VISION-01',
    };
    this.onBackToStudio = onBackToStudio;
    this.onPreviewParams = onPreviewParams;
    this.activeTunableParam = null;
    this.thresholdMaskEnabled = true;
    this.showOperatorRaster = false;
    this.paramPreviewState = null;
    this._previewAbort = null;
    this._previewTimer = null;
    this._previewSeq = 0;

    this.activeTab = initialTab;
    this.replaySubTab = 'gate'; // 'gate' | 'spc' | 'ngwall'
    this.spcChartType = 'control'; // 'control' | 'histogram' | 'boxplot'
    this.spcLimitMode = 'draft'; // 'draft' | 'baseline'
    this.spcCheckId = bundle.contracts.output.checks.find(c => c.kind !== 'gate')?.id || null;
    this.spcAlertPolicy = {maxOosCount: 3, minCpk: 1.33, maxCa: 0.25, enableNelson: true};

    this.replayPool = buildReplayPool(bundle);
    this.sampleIdx = 0;
    this.templateWorkpieceId = null; // Designated single template WorkpieceInstance for Setup configuration
    this.selectedWorkpieceId = null; // Currently focused WorkpieceInstance in Setup (auto-defaults to templateWorkpieceId on multi-workpiece frames)
    this.workpieceFilter = 'all';    // 'all' | 'abnormal' | 'excluded'
    this.selectedCheckId = bundle.contracts.output.checks[1]?.id || bundle.contracts.output.checks[0]?.id || null;
    this.selectedInstanceId = null;
    this.setupDetailOpen = false; // Master-Detail Setup view: false = spacious check list, true = dedicated single-check touch editor
    this.checkFilter = 'all'; // 'all' | 'focus' | 'abnormal' | 'blocked'
    this.focusCheckIds = new Set(bundle.contracts.output.checks.filter(c => c.kind !== 'gate' && c.specEnabled).slice(0, 3).map(c => c.id));
    this.faultSimulation = null;
    this.focusedAlarmCode = null;
    this.autoRunning = false;
    this.autoTimer = null;

    // Shop-floor operational controls
    this.currentLotId = `LOT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-01`;
    this.imageSaveMode = 'ng_only'; // 'ng_only' | 'all'
    this.storagePolicy = {
      enableByDays: true,
      retainDays: 7,
      enableBySpace: true,
      triggerFreeGb: 50,
      targetFreeGb: 80,
      protectNgAndFault: true,
      simulatedFreeGb: 128,
      simulatedTotalGb: 512,
    };

    // Recipe-bound CI/CD release gate
    this.releaseGatePolicy = {
      maxOkToNg: 0,
      maxNgToOk: 0,
      maxCategoryChanges: 0,
      maxToFault: 0,
    };

    // MSA qualification state
    this.msaMode = 'static'; // 'static' | 'dynamic'
    this.msaCycles = 10;
    this.msaReport = null;
    this.msaExpandedCheckId = null;

    // Human review labels for NG Wall (sampleId -> 'CONFIRMED_NG' | 'FALSE_REJECT')
    this.humanReviews = new Map();
    this.ngWallPage = 0;

    // Pure-native Rust terminal state
    this.nativeAvailable = nativeFactoryBridge.isAvailable();
    this.nativeStatus = null;
    this.nativeBusy = false;
    this.machineState = 'READY';
    this.authSession = {username: 'operator', displayName: '操作员', role: 'operator'};
    this.lastNativeTimings = null;

    this.committedConfig = {tolerances: {}, paramOverrides: {}};
    this.draftConfig = {tolerances: {}, paramOverrides: {}};

    this.shiftStats = {
      frames: 0,
      total: 0,
      ok: 0,
      ng: 0,
      fault: 0,
      empty: 0,
      excluded: 0,
      ngByReason: new Map(),
      recentEvents: [],
      recentMeasurements: [],
      auditLog: [],
    };

    this.canvasMonitor = new WysiwygCanvas({
      mode: 'monitor',
      onPick: (checkId, instId, workpieceId = null) => {
        if (workpieceId) this.selectedWorkpieceId = workpieceId;
        if (checkId) this.selectedCheckId = checkId;
        this.selectedInstanceId = instId;
        this.setupDetailOpen = Boolean(checkId);
        this.activeTab = 'setup';
        this.render();
        this.canvasSetup.focusSelection();
      },
    });
    this.canvasSetup = new WysiwygCanvas({
      mode: 'setup',
      onPick: (checkId, instId, workpieceId = null) => {
        if (workpieceId) this.selectedWorkpieceId = workpieceId;
        if (checkId) {
          this.selectedCheckId = checkId;
          this.setupDetailOpen = true;
        }
        this.selectedInstanceId = instId;
        this.renderSetupFlowBar();
        this.renderSetupRight();
        this.syncCanvases(false);
      },
    });

    this._seedInitialEvent();
    this._buildShell();
    this.render();
    if (this.nativeAvailable) {
      void this._syncNativeStatus();
    }
  }

  _applyNativeStatus(status) {
    if (!status) return;
    this.nativeStatus = status;
    this.machineState = status.machineState || this.machineState;
    if (status.auth) this.authSession = status.auth;
    if (status.station?.lotId) this.currentLotId = status.station.lotId;
    if (status.station?.imageSaveMode) this.imageSaveMode = status.station.imageSaveMode;
    if (status.station?.storagePolicy) {
      this.storagePolicy = {
        ...this.storagePolicy,
        ...status.station.storagePolicy,
      };
    }
    if (status.disk) {
      this.storagePolicy.realPath = status.disk.path;
      this.storagePolicy.realFreeGb = status.disk.freeGb;
      this.storagePolicy.realTotalGb = status.disk.totalGb;
      this.storagePolicy.realUsedPct = status.disk.usedPct;
      this.storagePolicy.lowSpaceWarning = status.disk.lowSpaceWarning;
    }
    this.autoRunning = this.machineState === 'AUTO_RUN';
  }

  async _syncNativeStatus() {
    try {
      const status = await nativeFactoryBridge.getStatus();
      this._applyNativeStatus(status);
      this.render();
    } catch (err) {
      this._toast(`连接原生终端内核失败：${err?.message || err}`, 'error');
    }
  }

  async _runNativeInspect(sample, {productionTrigger = false, config = null} = {}) {
    if (!this.nativeAvailable) {
      this._toast('浏览器预览态无法执行纯原生 Rust 推理，请在桌面/独立终端中运行', 'error');
      return null;
    }
    const imgPath = sample?.assetFilePath;
    if (!imgPath) {
      this._toast('当前样本缺少本地 BMP 路径，请点击「选本地 BMP 实测」', 'error');
      return null;
    }
    if (this.nativeBusy) return null;
    this.nativeBusy = true;
    try {
      const cfg = config || (productionTrigger ? this.committedConfig : this.draftConfig);
      const payload = await nativeFactoryBridge.inspectLidPkgNative({
        imagePath: imgPath,
        imageName: sample.name || null,
        paramOverrides: cfg?.paramOverrides || {},
        productionTrigger,
      });
      if (payload?.status) this._applyNativeStatus(payload.status);
      const res = payload?.result;
      if (res) {
        sample.valuesByCheck = res.valuesByCheck || sample.valuesByCheck;
        if (Array.isArray(res.overlays) && res.overlays.length) {
          sample.overlays = res.overlays;
        }
        sample.cycleMs = Math.round(res.timingsMs?.totalMs ?? sample.cycleMs);
        sample.nativeVerified = true;
        sample.nativeCategory = res.categoryId;
        this.lastNativeTimings = res.timingsMs || null;
        const ev = this._evaluate(sample, cfg);
        this._recordTelemetry(ev, sample, this.sampleIdx);
        this.render();
        this._toast(
          `纯原生 Rust 完成：${res.categoryId} (${res.outcome}) · ${res.timingsMs?.totalMs ?? 0} ms${productionTrigger ? ' · 已写 LOT CSV & IO' : ''}`,
          res.outcome === 'OK' ? 'ok' : 'error',
        );
      }
      return res;
    } catch (err) {
      this._toast(`纯原生推理失败：${err?.message || err}`, 'error');
      await this._syncNativeStatus();
      return null;
    } finally {
      this.nativeBusy = false;
    }
  }

  async _pickAndRunNativeBmp() {
    if (!this.nativeAvailable) {
      this._toast('需在纯原生桌面/终端内核下打开本地图像', 'error');
      return;
    }
    try {
      const prod = this.machineState === 'AUTO_RUN';
      const cfg = prod ? this.committedConfig : this.draftConfig;
      const picked = await nativeFactoryBridge.pickAndInspectLidPkg({
        paramOverrides: cfg?.paramOverrides || {},
        productionTrigger: prod,
      });
      if (!picked) return;
      if (picked.status) this._applyNativeStatus(picked.status);
      const res = picked.result;
      if (res) {
        const s = this.currentSample();
        if (s) {
          s.assetFilePath = picked.imagePath;
          s.name = picked.imageName || s.name;
          s.workpieceSn = picked.imageName || s.workpieceSn;
          s.valuesByCheck = res.valuesByCheck;
          s.overlays = res.overlays || [];
          s.cycleMs = Math.round(res.timingsMs?.totalMs ?? 0);
          s.nativeVerified = true;
        }
        this.lastNativeTimings = res.timingsMs || null;
        if (s) this._recordTelemetry(this._evaluate(s, cfg), s, this.sampleIdx);
        this.render();
        this._toast(`实拍 BMP 推理：${res.categoryId} · ${res.timingsMs?.totalMs ?? 0} ms`, res.outcome === 'OK' ? 'ok' : 'error');
      }
    } catch (err) {
      this._toast(`本地 BMP 推理失败：${err?.message || err}`, 'error');
    }
  }

  async _setMachineState(nextState) {
    if (!this.nativeAvailable) {
      this.machineState = nextState;
      this.autoRunning = nextState === 'AUTO_RUN';
      this.render();
      return true;
    }
    try {
      const status = await nativeFactoryBridge.setState(nextState);
      this._applyNativeStatus(status);
      this.render();
      this._toast(`设备状态已切换至 ${MACHINE_STATE_META[nextState]?.label || nextState}`, 'info');
      return true;
    } catch (err) {
      this._toast(String(err?.message || err), 'error');
      return false;
    }
  }

  _openStateMenu() {
    const dlg = el('div', 'fh-modal-backdrop');
    const card = el('div', 'fh-modal-card');
    card.append(
      el('h3', '', '切换设备运行状态 (PackML 状态机)'),
      el('p', 'fh-muted', `当前状态：${MACHINE_STATE_META[this.machineState]?.label || this.machineState}。仅 AUTO_RUN 输出生产 IO 与正式 LOT CSV；AUTO_RUN 锁定改参。`),
    );
    const grid = el('div', 'fh-modal-grid');
    for (const [st, desc] of [
      ['READY', '就绪待机（可切配方、不可自动发 IO）'],
      ['AUTO_RUN', '自动运行（发 IO、写 LOT CSV、锁定改参）'],
      ['OFFLINE_TEST', '离线回测/验机（严禁发 IO 与污染正式报表）'],
      ['MAINTENANCE', '维护态（需工艺工程师以上，允许 IO 点动）'],
    ]) {
      const b = el('button', `fh-touch-btn${this.machineState === st ? ' is-primary' : ''}`);
      b.type = 'button';
      b.append(el('strong', '', MACHINE_STATE_META[st].label), el('span', 'fh-modal-sub', desc));
      b.onclick = async () => {
        const ok = await this._setMachineState(st);
        if (ok) dlg.remove();
      };
      grid.append(b);
    }
    const close = el('button', 'fh-foot-btn', '关闭');
    close.type = 'button';
    close.onclick = () => dlg.remove();
    card.append(grid, close);
    dlg.append(card);
    this.shell.append(dlg);
  }

  _openAuthModal() {
    const dlg = el('div', 'fh-modal-backdrop');
    const card = el('div', 'fh-modal-card');
    const curRole = ROLE_LABELS[this.authSession?.role] || '操作员';
    card.append(
      el('h3', '', `权限认证 (当前：${curRole})`),
      el('p', 'fh-muted', '口令采用加盐迭代 SHA-256 存储，默认 10 分钟无操作自动回落为操作员。测试账号：engineer / 2026，admin / 8888。'),
    );
    const form = el('div', 'fh-auth-form');
    const userSel = el('select', 'fh-auth-input');
    for (const [u, l] of [['engineer', 'engineer（工艺工程师）'], ['admin', 'admin（设备管理员）']]) {
      const opt = el('option', '', l);
      opt.value = u;
      userSel.append(opt);
    }
    const passIn = el('input', 'fh-auth-input');
    passIn.type = 'password';
    passIn.placeholder = '输入口令 (PIN)';
    form.append(userSel, passIn);

    const row = el('div', 'fh-modal-actions');
    const loginBtn = el('button', 'fh-touch-btn is-primary', '登录认证');
    loginBtn.type = 'button';
    loginBtn.onclick = async () => {
      try {
        if (this.nativeAvailable) {
          const status = await nativeFactoryBridge.login(userSel.value, passIn.value);
          this._applyNativeStatus(status);
        } else {
          this.authSession = {username: userSel.value, displayName: userSel.value === 'admin' ? '设备管理员' : '工艺工程师', role: userSel.value};
        }
        dlg.remove();
        this.render();
        this._toast(`已登录：${ROLE_LABELS[this.authSession.role] || this.authSession.role}`, 'ok');
      } catch (err) {
        this._toast(`登录失败：${err?.message || err}`, 'error');
      }
    };
    const logoutBtn = el('button', 'fh-foot-btn', '退回操作员');
    logoutBtn.type = 'button';
    logoutBtn.onclick = async () => {
      if (this.nativeAvailable) {
        const status = await nativeFactoryBridge.logout();
        this._applyNativeStatus(status);
      } else {
        this.authSession = {username: 'operator', displayName: '操作员', role: 'operator'};
      }
      dlg.remove();
      this.render();
      this._toast('已退回操作员权限', 'info');
    };
    const cancelBtn = el('button', 'fh-foot-btn', '取消');
    cancelBtn.type = 'button';
    cancelBtn.onclick = () => dlg.remove();
    row.append(loginBtn, logoutBtn, cancelBtn);
    card.append(form, row);
    dlg.append(card);
    this.shell.append(dlg);
    passIn.focus();
  }

  _seedInitialEvent() {
    const goldens = this.bundle.goldenSamples || [];
    if (goldens.length > 1) {
      goldens.forEach((s, idx) => {
        const ev = this._evaluate(s, this.committedConfig);
        this._recordTelemetry(ev, s, idx);
      });
      return;
    }
    const sample = this.currentSample();
    if (!sample) return;
    const ev = this._evaluate(sample, this.committedConfig);
    this._recordTelemetry(ev, sample, this.sampleIdx);
  }

  _resetShiftStats() {
    this.shiftStats.frames = 0;
    this.shiftStats.total = 0;
    this.shiftStats.ok = 0;
    this.shiftStats.ng = 0;
    this.shiftStats.fault = 0;
    this.shiftStats.empty = 0;
    this.shiftStats.excluded = 0;
    this.shiftStats.ngByReason.clear();
    this.shiftStats.recentEvents = [];
    this.shiftStats.recentMeasurements = [];
  }

  currentSample() {
    return this.replayPool[this.sampleIdx] || this.replayPool[0] || null;
  }

  _evaluate(sample, config = this.draftConfig) {
    const sim = this.faultSimulation || sample?.faultHint || null;
    return evaluateSample(this.bundle, sample, {
      tolerances: config.tolerances,
      paramOverrides: config.paramOverrides,
      faultSimulation: sim,
    });
  }

  _primaryDefectTag(evaluation) {
    if (evaluation.outcome !== 'NG') return null;
    if (evaluation.classification?.mode === 'classification' && evaluation.category) {
      const shortLabel = (evaluation.category.label || evaluation.category.id).replace(/（.*）/, '');
      return {id: evaluation.category.id, label: shortLabel};
    }
    const firstBad = evaluation.checkResults.find(r => r.status === 'NG' || r.status === 'NOT_FOUND');
    if (firstBad) return {id: firstBad.checkId, label: firstBad.check.title};
    return {id: 'NG', label: '其他不良'};
  }

  _recordTelemetry(evaluation, sample, poolIdx = this.sampleIdx) {
    this.shiftStats.frames += 1;
    const isMulti = Boolean(evaluation.frameSummary?.isMultiWorkpiece);
    if (isMulti) {
      for (const wp of evaluation.workpieceResults || []) {
        if (wp.outcome === 'EMPTY') {
          this.shiftStats.empty += 1;
          continue;
        }
        if (wp.outcome === 'EXCLUDED') {
          this.shiftStats.excluded += 1;
          continue;
        }
        this.shiftStats.total += 1;
        if (wp.outcome === 'OK') {
          this.shiftStats.ok += 1;
        } else if (wp.outcome === 'NG' || wp.outcome === 'UNKNOWN') {
          this.shiftStats.ng += 1;
          const firstBad = (wp.checkResults || []).find(r => r.status === 'NG' || r.status === 'NOT_FOUND');
          const tag = firstBad
            ? {id: firstBad.checkId, label: firstBad.check.title}
            : {id: wp.conditionReason || wp.category?.id || 'NG', label: CONDITION_REASON_LABELS[wp.conditionReason] || wp.category?.label || '不良'};
          const prev = this.shiftStats.ngByReason.get(tag.id) || {id: tag.id, label: tag.label, count: 0, sampleIdx: poolIdx, workpieceId: wp.instanceId};
          prev.count += 1;
          prev.sampleIdx = poolIdx;
          prev.workpieceId = wp.instanceId;
          this.shiftStats.ngByReason.set(tag.id, prev);
        } else {
          this.shiftStats.fault += 1;
        }
      }
    } else {
      this.shiftStats.total += 1;
      if (evaluation.outcome === 'OK') this.shiftStats.ok += 1;
      else if (evaluation.outcome === 'NG') {
        this.shiftStats.ng += 1;
        const tag = this._primaryDefectTag(evaluation);
        if (tag) {
          const prev = this.shiftStats.ngByReason.get(tag.id) || {id: tag.id, label: tag.label, count: 0, sampleIdx: poolIdx};
          prev.count += 1;
          prev.sampleIdx = poolIdx;
          this.shiftStats.ngByReason.set(tag.id, prev);
        }
      } else {
        this.shiftStats.fault += 1;
      }
    }
    const stampedSample = sample ? {...sample, lotId: this.currentLotId} : sample;
    const {eventRow, eventRows, measurementRows} = buildTelemetryRows(this.bundle, this.station, evaluation, stampedSample);
    if (isMulti && Array.isArray(eventRows) && eventRows.length) {
      for (const r of eventRows) {
        r.human_review_label = this.humanReviews.get(sample?.id) || null;
        this.shiftStats.recentEvents.unshift(r);
      }
    } else {
      eventRow.human_review_label = this.humanReviews.get(sample?.id) || null;
      this.shiftStats.recentEvents.unshift(eventRow);
    }
    if (this.shiftStats.recentEvents.length > 200) this.shiftStats.recentEvents.length = 200;
    this.shiftStats.recentMeasurements = measurementRows;
  }

  _hasUnappliedChanges() {
    return JSON.stringify(this.draftConfig) !== JSON.stringify(this.committedConfig);
  }

  _logAudit(type, detail, actor = '工艺员') {
    this.shiftStats.auditLog.unshift({
      at: new Date().toISOString(),
      type,
      actor,
      lotId: this.currentLotId,
      detail,
    });
    if (this.shiftStats.auditLog.length > 60) this.shiftStats.auditLog.length = 60;
  }

  _buildShell() {
    this.mountEl.replaceChildren();
    this.shell = el('div', 'fh-shell');

    // ── Top Industrial Touch Header ──
    this.topbar = el('header', 'fh-topbar');
    const brand = el('div', 'fh-brand');
    brand.append(
      el('span', 'fh-brand-tag', this.nativeAvailable ? 'NATIVE 2D HMI' : 'FACTORY HMI'),
      el('strong', 'fh-recipe-name', `${this.bundle.manifest.name} · v${this.bundle.manifest.version}`),
    );
    this.statePillBtn = el('button', 'fh-state-pill', 'READY');
    this.statePillBtn.type = 'button';
    this.statePillBtn.title = '切换 PackML 机器运行状态';
    this.statePillBtn.onclick = () => this._openStateMenu();
    this.lotBtn = el('button', 'fh-lot-pill', `LOT: ${this.currentLotId}`);
    this.lotBtn.type = 'button';
    this.lotBtn.onclick = () => this._openLotKeypad();
    brand.append(this.statePillBtn, this.lotBtn);

    this.nav = el('nav', 'fh-nav');
    this.nav.setAttribute('role', 'tablist');
    this.tabBtns = new Map();
    for (const [id, label] of [
      ['monitor', '主监控'],
      ['setup', '模板配置'],
      ['replay', '回测 & SPC'],
      ['manual', '验机 & 运维'],
    ]) {
      const btn = el('button', 'fh-tab', label);
      btn.type = 'button';
      btn.dataset.tab = id;
      btn.onclick = () => {
        if (id === 'setup') this.setupDetailOpen = false;
        this.activeTab = id;
        this.render();
        if (id === 'setup' && this.selectedWorkpieceId) {
          this.canvasSetup.focusSelection();
        }
      };
      this.tabBtns.set(id, btn);
      this.nav.append(btn);
    }

    const rightControls = el('div', 'fh-topbar-right');
    this.roleBtn = el('button', 'fh-top-btn fh-role-pill', '👤 操作员');
    this.roleBtn.type = 'button';
    this.roleBtn.onclick = () => this._openAuthModal();
    this.saveModeBtn = el('button', 'fh-top-btn fh-save-pill', '存图: 仅存 NG');
    this.saveModeBtn.type = 'button';
    this.saveModeBtn.onclick = async () => {
      const next = this.imageSaveMode === 'ng_only' ? 'all' : 'ng_only';
      if (this.nativeAvailable) {
        try {
          const status = await nativeFactoryBridge.setSaveMode(next);
          this._applyNativeStatus(status);
        } catch (err) {
          this._toast(`切换存图策略失败：${err?.message || err}`, 'error');
          return;
        }
      } else {
        this.imageSaveMode = next;
      }
      this._logAudit('SAVE_MODE_CHANGED', `存图模式切换为 ${this.imageSaveMode === 'all' ? '全量存图' : '仅存 NG'}`, ROLE_LABELS[this.authSession?.role] || '操作员');
      this.render();
      this._toast(`已切换存图策略：${this.imageSaveMode === 'all' ? '全量存图（OK+NG）' : '仅存 NG / FAULT'}`, 'info');
    };

    this.resetAlarmBtn = el('button', 'fh-top-btn fh-reset-alarm-btn', '错误复位');
    this.resetAlarmBtn.type = 'button';
    this.resetAlarmBtn.onclick = async () => {
      const hadFault = Boolean(this.faultSimulation) || this.machineState === 'FAULT' || Boolean(this.nativeStatus?.activeAlarms?.length);
      this.faultSimulation = null;
      this.focusedAlarmCode = null;
      if (this.nativeAvailable) {
        try {
          const status = await nativeFactoryBridge.resetAlarms();
          this._applyNativeStatus(status);
        } catch (err) {
          this._toast(`复位失败：${err?.message || err}`, 'error');
        }
      } else if (this.machineState === 'FAULT') {
        this.machineState = 'READY';
      }
      this._logAudit('ALARM_RESET', hadFault ? '操作员执行故障/联锁复位' : '操作员执行状态复位', ROLE_LABELS[this.authSession?.role] || '操作员');
      this.render();
      this._toast(hadFault ? '已解除故障联锁、复位 IO 并写入审计日志' : '当前无锁存故障，状态已复位', 'ok');
    };

    this.importInput = el('input', '');
    this.importInput.type = 'file';
    this.importInput.accept = '.json,.agentcv-bundle';
    this.importInput.hidden = true;
    this.importInput.onchange = async () => {
      const file = this.importInput.files?.[0];
      if (!file) return;
      try {
        const next = JSON.parse(await file.text());
        if (next.schema !== 'agentcv-factory-bundle-1') throw new Error('不是有效的 .agentcv-bundle 文件');
        this.loadBundle(next);
      } catch (err) {
        this._toast(`导入配方失败：${err.message}`, 'error');
      }
      this.importInput.value = '';
    };
    const importBtn = el('button', 'fh-top-btn', '导入配方');
    importBtn.type = 'button';
    importBtn.onclick = () => this.importInput.click();

    rightControls.append(this.roleBtn, this.saveModeBtn, this.resetAlarmBtn, this.importInput, importBtn);
    if (this.onBackToStudio) {
      const backBtn = el('button', 'fh-top-btn', '返回 Studio');
      backBtn.type = 'button';
      backBtn.onclick = () => this.onBackToStudio();
      rightControls.append(backBtn);
    }

    this.topbar.append(brand, this.nav, rightControls);

    // ── Active Alarm Banner ──
    this.alarmStrip = el('button', 'fh-alarm-strip');
    this.alarmStrip.type = 'button';
    this.alarmStrip.hidden = true;
    this.alarmStrip.onclick = () => {
      if (!this.focusedAlarmCode) return;
      this.activeTab = 'manual';
      this.render();
    };

    // ── Main Content Panes ──
    this.stage = el('main', 'fh-stage');
    this.paneMonitor = el('section', 'fh-pane fh-pane-monitor');
    this.paneSetup = el('section', 'fh-pane fh-pane-setup');
    this.paneReplay = el('section', 'fh-pane fh-pane-replay');
    this.paneManual = el('section', 'fh-pane fh-pane-manual');
    this.stage.append(this.paneMonitor, this.paneSetup, this.paneReplay, this.paneManual);

    // Setup Split Structure
    const setupSplit = el('div', 'fh-setup-split');
    const setupLeft = el('div', 'fh-setup-left');
    this.setupSimBar = el('div', 'fh-sim-bar');
    this.setupFlowBar = el('div', 'fh-flow-strip');
    const setupCanvasHost = el('div', 'fh-canvas-host');
    this.setupPreviewHud = el('div', 'fh-preview-hud');
    this.setupPreviewHud.hidden = true;
    setupCanvasHost.append(this.canvasSetup.root, this.setupPreviewHud);
    const setupFloatZoom = el('div', 'fh-float-zoom');
    for (const [label, fn] of [
      ['−', () => this.canvasSetup.zoomBy(0.8)],
      ['适配', () => this.canvasSetup.fit()],
      ['聚焦选中', () => this.canvasSetup.focusSelection()],
      ['+', () => this.canvasSetup.zoomBy(1.25)],
    ]) {
      const b = el('button', 'fh-zoom-btn', label);
      b.type = 'button';
      b.onclick = fn;
      setupFloatZoom.append(b);
    }
    setupCanvasHost.append(setupFloatZoom);
    setupLeft.append(this.setupSimBar, this.setupFlowBar, setupCanvasHost);

    this.setupRight = el('aside', 'fh-setup-right');
    setupSplit.append(setupLeft, this.setupRight);
    this.setupFooter = el('footer', 'fh-setup-footer');
    this.paneSetup.append(setupSplit, this.setupFooter);

    // Monitor Structure (Clean 3-meter walk-by operator screen)
    const monSplit = el('div', 'fh-monitor-split');
    const monLeft = el('div', 'fh-canvas-host');
    this.monHudPill = el('div', 'fh-mon-hud');
    monLeft.append(this.canvasMonitor.root, this.monHudPill);
    this.monRight = el('aside', 'fh-monitor-right');
    monSplit.append(monLeft, this.monRight);
    this.paneMonitor.append(monSplit);

    this.toastEl = el('div', 'fh-toast');
    this.toastEl.hidden = true;

    this.shell.append(this.topbar, this.alarmStrip, this.stage, this.toastEl);
    this.keypad = new TouchKeypadSheet(this.shell);
    this.mountEl.append(this.shell);
  }

  _openLotKeypad() {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    this.keypad.open({
      mode: 'text',
      title: '切换生产批次号 (LOT)',
      subtitle: '新批次号将写入后续所有 MES 遥测记录与存图目录',
      value: this.currentLotId,
      presets: [
        {label: `今日白班 (${today}-A)`, value: `LOT-${today}-A`},
        {label: `今日夜班 (${today}-B)`, value: `LOT-${today}-B`},
        {label: '首件试产 (FAI)', value: `FAI-${today}`},
      ],
      onCommit: async nextLot => {
        const prev = this.currentLotId;
        if (this.nativeAvailable) {
          try {
            const status = await nativeFactoryBridge.setLot(nextLot);
            this._applyNativeStatus(status);
          } catch (err) {
            this._toast(`切换批次失败：${err?.message || err}`, 'error');
            return;
          }
        } else {
          this.currentLotId = nextLot;
        }
        this._logAudit('LOT_CHANGED', `批次切换：${prev} → ${nextLot}`, ROLE_LABELS[this.authSession?.role] || '操作员');
        this.render();
        this._toast(`当前批次已切换为 ${nextLot}`, 'ok');
      },
    });
  }

  loadBundle(nextBundle) {
    this.bundle = nextBundle;
    this.replayPool = buildReplayPool(nextBundle);
    this.sampleIdx = 0;
    this.committedConfig = {tolerances: {}, paramOverrides: {}};
    this.draftConfig = {tolerances: {}, paramOverrides: {}};
    this.templateWorkpieceId = null;
    this.selectedWorkpieceId = null;
    this.workpieceFilter = 'all';
    this.selectedCheckId = nextBundle.contracts.output.checks[1]?.id || nextBundle.contracts.output.checks[0]?.id || null;
    this.setupDetailOpen = false;
    this.activeTunableParam = null;
    this.showOperatorRaster = false;
    this.paramPreviewState = null;
    this._cancelPendingPreview();
    this.spcCheckId = nextBundle.contracts.output.checks.find(c => c.kind !== 'gate')?.id || null;
    this.focusCheckIds = new Set(nextBundle.contracts.output.checks.filter(c => c.kind !== 'gate' && c.specEnabled).slice(0, 3).map(c => c.id));
    this.selectedInstanceId = null;
    this.faultSimulation = null;
    this.msaReport = null;
    this.humanReviews.clear();
    this._resetShiftStats();
    this._seedInitialEvent();
    this._buildShell();
    this.render();
    this._toast(`已载入配方：${nextBundle.manifest.name} v${nextBundle.manifest.version}`, 'info');
  }

  _toast(text, level = 'info') {
    this.toastEl.textContent = text;
    this.toastEl.className = `fh-toast is-${level}`;
    this.toastEl.hidden = false;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { this.toastEl.hidden = true; }, 3200);
  }

  /**
   * For multi-workpiece frames in Setup ("模板配置"), ALWAYS resolve one designated
   * single WorkpieceInstance as the Template Reference instead of dumping all N instances
   * into the right sidebar at once.
   */
  _resolveSetupWorkpiece(ev) {
    const fs = ev?.frameSummary;
    const wps = ev?.workpieceResults || [];
    if (!fs?.isMultiWorkpiece || !wps.length) return null;
    const byId = id => (id ? wps.find(w => w.instanceId === id) || null : null);
    let picked = byId(this.selectedWorkpieceId) || byId(this.templateWorkpieceId);
    if (!picked) {
      picked = wps.find(w => !['EMPTY', 'EXCLUDED'].includes(w.outcome)) || wps[0];
    }
    if (picked) {
      this.selectedWorkpieceId = picked.instanceId;
      if (!byId(this.templateWorkpieceId)) this.templateWorkpieceId = picked.instanceId;
    }
    return picked || null;
  }

  _cancelPendingPreview() {
    clearTimeout(this._previewTimer);
    this._previewTimer = null;
    this._previewAbort?.abort();
    this._previewAbort = null;
    this._previewSeq += 1;
  }

  _ensureSampleBaseline(sample) {
    if (!sample || sample._baselineSnapshot) return;
    sample._baselineSnapshot = {
      overlays: sample.overlays,
      valuesByCheck: sample.valuesByCheck,
      workpieces: sample.workpieces,
      cycleMs: sample.cycleMs,
      recordedCategory: sample.recordedCategory,
      stepEvidence: sample.stepEvidence,
    };
  }

  _restoreSampleBaseline(sample) {
    if (!sample?._baselineSnapshot) return;
    Object.assign(sample, sample._baselineSnapshot);
    sample.liveParamKey = null;
  }

  _hasActiveParamOverrides() {
    const ov = this.draftConfig?.paramOverrides || {};
    const tunables = this.bundle?.contracts?.tunableParams || [];
    return Object.entries(ov).some(([path, val]) => {
      if (typeof val !== 'number' || !Number.isFinite(val)) return false;
      const spec = tunables.find(t => t.paramPath === path);
      return spec ? val !== spec.defaultValue : true;
    });
  }

  _activeGrayThresholdPreview() {
    const tunables = this.bundle?.contracts?.tunableParams || [];
    const active = isGrayThresholdParam(this.activeTunableParam)
      ? this.activeTunableParam
      : tunables.find(t => isGrayThresholdParam(t) && this.draftConfig.paramOverrides[t.paramPath] !== undefined && this.draftConfig.paramOverrides[t.paramPath] !== t.defaultValue);
    if (!active) return null;
    const val = this.draftConfig.paramOverrides[active.paramPath] ?? active.defaultValue;
    return {
      param: active,
      threshold: val,
      label: active.label,
      enabled: this.thresholdMaskEnabled,
    };
  }

  _activeNodeRasterPreview() {
    const sample = this.currentSample();
    const map = sample?.nodePreviewImages;
    if (!map || typeof map !== 'object') return null;
    const selChk = this.bundle?.contracts?.output?.checks?.find(c => c.id === this.selectedCheckId);
    const preferredNodeId = this.activeTunableParam?.nodeId || selChk?.nodeId || null;
    if (preferredNodeId && map[preferredNodeId]?.dataURL) {
      return {nodeId: preferredNodeId, ...map[preferredNodeId]};
    }
    const firstKey = Object.keys(map).find(k => map[k]?.dataURL);
    return firstKey ? {nodeId: firstKey, ...map[firstKey]} : null;
  }

  _renderSetupPreviewHud() {
    if (!this.setupPreviewHud) return;
    const thrPreview = this._activeGrayThresholdPreview();
    const rasterPreview = this._activeNodeRasterPreview();
    const st = this.paramPreviewState;
    if (!st && !thrPreview && !rasterPreview) {
      this.setupPreviewHud.hidden = true;
      this.setupPreviewHud.replaceChildren();
      return;
    }
    this.setupPreviewHud.hidden = false;
    this.setupPreviewHud.replaceChildren();
    if (st) {
      const badge = el('span', `fh-preview-pill is-${st.status}`, st.text);
      this.setupPreviewHud.append(badge);
    }
    if (thrPreview) {
      const toggle = el('button', `fh-preview-mask-btn${thrPreview.enabled ? ' is-on' : ''}`,
        `${thrPreview.label} > ${thrPreview.threshold} 掩膜: ${thrPreview.enabled ? '开' : '关'}`);
      toggle.type = 'button';
      toggle.onclick = () => {
        this.thresholdMaskEnabled = !this.thresholdMaskEnabled;
        this._renderSetupPreviewHud();
        this.syncCanvases(false);
      };
      this.setupPreviewHud.append(toggle);
    }
    if (rasterPreview) {
      const rasterBtn = el('button', `fh-preview-mask-btn${this.showOperatorRaster ? ' is-on' : ''}`,
        this.showOperatorRaster ? `视图: 算子图 (${rasterPreview.label})` : `切算子图 (${rasterPreview.label})`);
      rasterBtn.type = 'button';
      rasterBtn.onclick = () => {
        this.showOperatorRaster = !this.showOperatorRaster;
        this._renderSetupPreviewHud();
        this.syncCanvases(false);
      };
      this.setupPreviewHud.append(rasterBtn);
    }
  }

  _scheduleLiveParamPreview(changedParam = null, {immediate = false} = {}) {
    this._cancelPendingPreview();
    const sample = this.currentSample();
    if (!sample) return;

    if (!this._hasActiveParamOverrides()) {
      this._restoreSampleBaseline(sample);
      this.paramPreviewState = null;
      this._renderSetupPreviewHud();
      this.renderSetupFlowBar();
      this.renderSetupRight();
      this.renderSetupFooter();
      this.syncCanvases(false);
      return;
    }

    const hasStudioBackend = typeof this.onPreviewParams === 'function';
    const hasNativeLidBackend = !hasStudioBackend && this.nativeAvailable && Boolean(sample.assetFilePath);
    if (!hasStudioBackend && !hasNativeLidBackend) {
      this.paramPreviewState = {
        status: 'static',
        text: '静态快照模式（无本地算子后端，实时掩膜可用；桌面版可实算更新轮廓）',
      };
      this._renderSetupPreviewHud();
      return;
    }

    const curVal = changedParam ? (this.draftConfig.paramOverrides[changedParam.paramPath] ?? changedParam.defaultValue) : '';
    const unit = changedParam?.unit ? ` ${changedParam.unit}` : '';
    this.paramPreviewState = {
      status: 'computing',
      text: `⟳ 正在实算：${changedParam?.label || '算法参数'}${curVal !== '' ? ` = ${curVal}${unit}` : ''}…`,
    };
    this._renderSetupPreviewHud();

    const seq = ++this._previewSeq;
    const overridesSnapshot = {...this.draftConfig.paramOverrides};
    const delayMs = immediate ? 40 : 150;
    this._previewTimer = setTimeout(async () => {
      if (seq !== this._previewSeq) return;
      const ctrl = new AbortController();
      this._previewAbort = ctrl;
      try {
        let res;
        if (hasStudioBackend) {
          res = await this.onPreviewParams({
            sample,
            paramOverrides: overridesSnapshot,
            changedParam,
            signal: ctrl.signal,
          });
        } else {
          const t0 = performance.now();
          const payload = await nativeFactoryBridge.inspectLidPkgNative({
            imagePath: sample.assetFilePath,
            imageName: sample.name || null,
            paramOverrides: overridesSnapshot,
            productionTrigger: false,
          });
          const r = payload?.result;
          res = r ? {
            ok: true,
            mode: 'live',
            elapsedMs: Math.round(r.timingsMs?.totalMs ?? (performance.now() - t0)),
            samplePatch: {
              overlays: Array.isArray(r.overlays) ? r.overlays : [],
              valuesByCheck: r.valuesByCheck || {},
              workpieces: r.workpieces || [],
              nodePreviewImages: {},
              stepEvidence: {},
              cycleMs: Math.round(r.timingsMs?.totalMs ?? sample.cycleMs),
              recordedCategory: r.categoryId || sample.recordedCategory,
              liveParamKey: computeParamOverridesKey(overridesSnapshot),
            },
          } : {ok: false, reason: '原生引擎未返回结果'};
        }
        if (seq !== this._previewSeq || ctrl.signal.aborted || res?.aborted) return;
        if (res?.ok && res.samplePatch) {
          this._ensureSampleBaseline(sample);
          Object.assign(sample, res.samplePatch);
          const diff = computeSampleVisualDiff(sample._baselineSnapshot, sample);
          const hasWpDelta = diff.wpCountBefore !== diff.wpCountAfter;
          const hasGeoDelta = diff.maxShiftPx >= 0.05 || diff.overlayCountBefore !== diff.overlayCountAfter;
          const hasAnyDelta = hasWpDelta || hasGeoDelta || diff.changedValueCount > 0;
          const detailParts = [`${res.elapsedMs} ms`];
          if (hasWpDelta) detailParts.push(`检出 ${diff.wpCountBefore}→${diff.wpCountAfter} 件`);
          if (diff.maxShiftPx >= 0.05) detailParts.push(`轮廓位移 ${diff.maxShiftPx.toFixed(1)} px`);
          if (diff.changedValueCount > 0) detailParts.push(`数值变动 ${diff.changedValueCount} 项`);
          const text = hasAnyDelta
            ? `✓ 实算已更新 · ${detailParts.join(' · ')} · 黄虚线=调前基准`
            : `✓ 实算完成 · ${res.elapsedMs} ms · 本步未引起轮廓/数值变化（可加大步长或切算子图）`;
          this.paramPreviewState = {
            status: 'live',
            ms: res.elapsedMs,
            diff,
            text,
          };
          this.renderSetupFlowBar();
          this.renderSetupRight();
          this.renderSetupFooter();
          this.syncCanvases(false);
          this._renderSetupPreviewHud();
        } else {
          this.paramPreviewState = {
            status: res?.mode === 'static' ? 'static' : 'error',
            text: res?.reason ? `⚠ ${res.reason}` : '⚠ 实算预览未返回结果',
          };
          this._renderSetupPreviewHud();
        }
      } catch (err) {
        if (seq !== this._previewSeq || ctrl.signal.aborted) return;
        this.paramPreviewState = {
          status: 'error',
          text: `⚠ 实算失败：${err?.message || err}`,
        };
        this._renderSetupPreviewHud();
      }
    }, delayMs);
  }

  syncCanvases(autoFocus = false) {
    const sample = this.currentSample();
    const evaluation = this._evaluate(sample, this.draftConfig);
    const setupWp = this._resolveSetupWorkpiece(evaluation);
    const hasLiveDiff = Boolean(
      sample?._baselineSnapshot
      && sample.liveParamKey
      && sample.liveParamKey === computeParamOverridesKey(this.draftConfig.paramOverrides)
      && this._hasActiveParamOverrides(),
    );
    const thrPreview = this._activeGrayThresholdPreview();
    const evidenceCheck = this.bundle.contracts.output.checks.find(check => check.id === this.selectedCheckId && measurementDefinitionValid(check));
    const rasterPreview = this.showOperatorRaster && !evidenceCheck ? this._activeNodeRasterPreview() : null;
    this.canvasSetup.setData({
      sample,
      evaluation,
      selectedWorkpieceId: setupWp?.instanceId || null,
      selectedCheckId: this.selectedCheckId,
      selectedInstanceId: this.selectedInstanceId,
      baselineOverlays: hasLiveDiff ? sample._baselineSnapshot.overlays : null,
      thresholdPreview: thrPreview ? {threshold: thrPreview.threshold, label: thrPreview.label, enabled: thrPreview.enabled} : null,
      overrideImageUrl: rasterPreview?.dataURL || null,
      autoFocus,
    });
    this.canvasMonitor.setData({
      sample,
      evaluation: this._evaluate(sample, this.committedConfig),
      selectedWorkpieceId: null,
      selectedCheckId: null,
      selectedInstanceId: null,
    });
    this._renderSetupPreviewHud();
  }

  render() {
    for (const [id, btn] of this.tabBtns) {
      btn.setAttribute('aria-selected', String(this.activeTab === id));
    }
    this.paneMonitor.hidden = this.activeTab !== 'monitor';
    this.paneSetup.hidden = this.activeTab !== 'setup';
    this.paneReplay.hidden = this.activeTab !== 'replay';
    this.paneManual.hidden = this.activeTab !== 'manual';

    const sample = this.currentSample();
    const evaluation = this._evaluate(sample, this.draftConfig);

    // Sync top bar operational pills
    if (this.statePillBtn) {
      const sm = MACHINE_STATE_META[this.machineState] || MACHINE_STATE_META.READY;
      this.statePillBtn.textContent = sm.label;
      this.statePillBtn.className = `fh-state-pill is-${sm.tone}`;
    }
    if (this.roleBtn) {
      const r = this.authSession?.role || 'operator';
      this.roleBtn.textContent = `👤 ${ROLE_LABELS[r] || r}`;
      this.roleBtn.classList.toggle('is-privileged', r !== 'operator');
    }
    if (this.lotBtn) this.lotBtn.textContent = `LOT: ${this.currentLotId}`;
    if (this.saveModeBtn) {
      this.saveModeBtn.textContent = this.imageSaveMode === 'all' ? '存图: 全量' : '存图: 仅NG';
      this.saveModeBtn.classList.toggle('is-save-all', this.imageSaveMode === 'all');
    }
    const nativeAlarms = this.nativeStatus?.activeAlarms || [];
    const mergedAlarms = [...nativeAlarms, ...evaluation.alarms];
    const isFaulted = this.machineState === 'FAULT' || evaluation.outcome === 'FAULT' || mergedAlarms.some(a => a.stopLine);
    if (this.resetAlarmBtn) {
      this.resetAlarmBtn.classList.toggle('is-alert', isFaulted);
    }

    if (mergedAlarms.length) {
      const top = mergedAlarms[0];
      this.focusedAlarmCode = top.code;
      this.alarmStrip.hidden = false;
      this.alarmStrip.className = `fh-alarm-strip is-${(top.severity || 'WARN').toLowerCase()}`;
      this.alarmStrip.textContent = `⚠ [${top.code}] ${top.title}${top.detail ? ` (${top.detail})` : ''}  —  共 ${mergedAlarms.length} 条活动报警 · 点击排障 →`;
    } else {
      this.alarmStrip.hidden = true;
    }

    this.syncCanvases(false);
    if (this.activeTab === 'monitor') this.renderMonitor();
    else if (this.activeTab === 'setup') {
      this.renderSetupSimBar();
      this.renderSetupFlowBar();
      this.renderSetupRight();
      this.renderSetupFooter();
    } else if (this.activeTab === 'replay') this.renderReplay();
    else if (this.activeTab === 'manual') this.renderManual();
  }

  // ── Visual Classification Decision Flow Diagram (分类判定图) ───────────────
  _buildClassificationFlow(ev, {compact = false} = {}) {
    const wrap = el('div', `fh-flow-diagram${compact ? ' is-compact' : ''}`);
    const head = el('div', 'fh-flow-head');
    const cat = ev.category || {id: ev.outcome, label: ev.outcome, quality: ev.outcome === 'OK' ? 'good' : 'bad'};
    const catCls = categoryTone(cat);
    head.append(
      el('span', 'fh-flow-title', ev.classification?.mode === 'classification' ? '分类判定流（按优先级短路）' : '量测判定流'),
      el('span', `fh-flow-result is-${catCls}`, `当前归类：${cat.id} · ${cat.label}`),
    );
    wrap.append(head);

    const track = el('div', 'fh-flow-track');

    const gateRes = ev.checkResults.find(r => r.check.kind === 'gate');
    if (gateRes) {
      const gateTone = STATE_META[gateRes.status]?.tone || 'pass';
      const gateNode = el('button', `fh-flow-node is-gate is-${gateTone}`);
      gateNode.type = 'button';
      gateNode.append(
        el('div', 'fh-flow-node-top', `前置 · ${gateRes.status === 'PASS' ? '✓ 通过' : '✕ 阻断'}`),
        el('strong', 'fh-flow-node-cat', gateRes.check.title),
        el('span', 'fh-flow-node-detail', gateRes.summaryText),
      );
      gateNode.onclick = () => {
        this.selectedCheckId = gateRes.checkId;
        this.selectedInstanceId = gateRes.worstInstance?.instanceId || null;
        this.setupDetailOpen = true;
        this.activeTab = 'setup';
        this.render();
        this.canvasSetup.focusSelection();
      };
      track.append(gateNode, el('span', 'fh-flow-arrow', '→'));
    }

    const trace = ev.classification?.ruleTrace || [];
    trace.forEach((step, idx) => {
      const statusTone = step.status === 'MATCHED'
        ? (step.quality === 'good' ? 'matched-good' : step.quality === 'undetermined' ? 'matched-warn' : 'matched-bad')
        : step.status === 'FAULT'
          ? 'fault'
          : step.status === 'BYPASSED'
            ? 'bypassed'
            : 'unmatched';
      const statusLabel = step.status === 'MATCHED'
        ? '● 命中'
        : step.status === 'FAULT'
          ? '⚡ 故障'
          : step.status === 'BYPASSED'
            ? '跳过'
            : '未命中';

      const node = el('button', `fh-flow-node is-${statusTone}`);
      node.type = 'button';
      node.dataset.ruleId = step.id;
      node.append(
        el('div', 'fh-flow-node-top', `P${step.priority} · ${statusLabel}`),
        el('strong', 'fh-flow-node-cat', `${step.categoryId}`),
        el('span', 'fh-flow-node-sub', step.categoryLabel.replace(/（.*）/, '')),
        el('span', 'fh-flow-node-detail', step.detail || step.summary),
      );
      node.onclick = () => {
        const targetId = step.checkIds?.find(cid => ev.checkResults.some(r => r.checkId === cid && r.status === 'NG'))
          || step.checkIds?.[0]
          || null;
        if (targetId) {
          this.selectedCheckId = targetId;
          const r = ev.checkResults.find(x => x.checkId === targetId);
          this.selectedInstanceId = r?.worstInstance?.instanceId || null;
          this.setupDetailOpen = true;
          this.activeTab = 'setup';
          this.render();
          this.canvasSetup.focusSelection();
        }
      };
      track.append(node);
      if (idx < trace.length - 1) track.append(el('span', 'fh-flow-arrow', '→'));
    });

    const faultActive = ev.outcome === 'FAULT';
    const faultNode = el('div', `fh-flow-node is-fault-exit${faultActive ? ' is-fault-active' : ''}`);
    faultNode.append(
      el('div', 'fh-flow-node-top', faultActive ? '⚡ 触发' : '独立出口'),
      el('strong', 'fh-flow-node-cat', 'FAULT'),
      el('span', 'fh-flow-node-detail', faultActive ? (ev.faultCode || '执行故障') : '不计入 NG'),
    );
    track.append(el('span', 'fh-flow-sep', '|'), faultNode);

    wrap.append(track);
    return wrap;
  }

  renderSetupFlowBar() {
    this.setupFlowBar.replaceChildren();
    const sample = this.currentSample();
    if (!sample) return;
    const ev = this._evaluate(sample, this.draftConfig);
    this.setupFlowBar.append(this._buildClassificationFlow(ev));
  }

  // ── Multi-Workpiece Frame Map / Instance Switcher (tray-grid & dynamic-multi) ─
  _buildWorkpieceNavigator(ev, {surface = 'setup'} = {}) {
    const fs = ev.frameSummary;
    const wps = ev.workpieceResults || [];
    if (!fs?.isMultiWorkpiece || !wps.length) return null;

    const wrap = el('div', `fh-wp-nav is-${surface}`);
    const head = el('div', 'fh-wp-nav-head');
    const modeLabel = fs.mode === 'tray-grid' && fs.rows && fs.cols
      ? `固定槽位 ${fs.rows}×${fs.cols}`
      : `独立工件 (${fs.totalInstances} 件)`;
    head.append(el('span', 'fh-wp-nav-title', modeLabel));

    const badges = el('div', 'fh-wp-nav-stats');
    badges.append(el('span', 'fh-wp-stat is-ok', `OK ${fs.okCount}`));
    if (fs.ngCount) badges.append(el('span', 'fh-wp-stat is-ng', `NG ${fs.ngCount}`));
    if (fs.faultCount) badges.append(el('span', 'fh-wp-stat is-fault', `故障 ${fs.faultCount}`));
    if (fs.emptyCount) badges.append(el('span', 'fh-wp-stat is-empty', `空槽 ${fs.emptyCount}`));
    if (fs.excludedCount) badges.append(el('span', 'fh-wp-stat is-excluded', `排除 ${fs.excludedCount}`));
    if (fs.unknownCount) badges.append(el('span', 'fh-wp-stat is-not_found', `未知 ${fs.unknownCount}`));
    head.append(badges);
    wrap.append(head);

    if (surface === 'setup') {
      const bar = el('div', 'fh-wp-filter-row');
      const allBtn = el('button', `fh-wp-pill${this.selectedWorkpieceId === null ? ' is-active' : ''}`, `全帧总览 (${wps.length})`);
      allBtn.type = 'button';
      allBtn.onclick = () => {
        this.selectedWorkpieceId = null;
        this.selectedInstanceId = null;
        this.renderSetupRight();
        this.syncCanvases(false);
        this.canvasSetup.fit();
      };
      bar.append(allBtn);

      if (fs.mode !== 'tray-grid' || wps.length > 12) {
        const abnormalN = fs.ngCount + fs.faultCount + fs.unknownCount;
        for (const [fid, lbl] of [
          ['all', '全部'],
          ['abnormal', `异常 (${abnormalN})`],
          ...(fs.excludedCount ? [['excluded', `不可评估 (${fs.excludedCount})`]] : []),
        ]) {
          const fb = el('button', `fh-wp-filter-btn${this.workpieceFilter === fid ? ' is-on' : ''}`, lbl);
          fb.type = 'button';
          fb.onclick = () => {
            this.workpieceFilter = fid;
            this.renderSetupRight();
          };
          bar.append(fb);
        }
      }
      wrap.append(bar);
    }

    const filteredWps = (surface === 'setup' && this.workpieceFilter === 'abnormal')
      ? wps.filter(w => ['NG', 'FAULT', 'UNKNOWN'].includes(w.outcome))
      : (surface === 'setup' && this.workpieceFilter === 'excluded')
        ? wps.filter(w => w.outcome === 'EXCLUDED')
        : wps;

    const onSelectWp = wp => {
      this.selectedWorkpieceId = wp.instanceId;
      this.selectedInstanceId = null;
      const firstBadChk = (wp.checkResults || []).find(r => r.status === 'NG' || r.status === 'NOT_FOUND');
      if (firstBadChk) this.selectedCheckId = firstBadChk.checkId;
      if (surface === 'monitor') {
        this.activeTab = 'setup';
        this.render();
        this.canvasSetup.focusSelection();
      } else {
        this.renderSetupFlowBar();
        this.renderSetupRight();
        this.syncCanvases(true);
      }
    };

    if (fs.mode === 'tray-grid' && fs.rows && fs.cols && (surface === 'monitor' || this.workpieceFilter === 'all')) {
      const grid = el('div', 'fh-tray-matrix');
      grid.style.gridTemplateColumns = `repeat(${fs.cols}, minmax(0, 1fr))`;
      const byRC = new Map();
      for (const wp of wps) {
        if (Number.isInteger(wp.slot?.row) && Number.isInteger(wp.slot?.col)) {
          byRC.set(`${wp.slot.row}:${wp.slot.col}`, wp);
        }
      }
      for (let r = 0; r < fs.rows; r++) {
        for (let c = 0; c < fs.cols; c++) {
          const wp = byRC.get(`${r}:${c}`) || wps[r * fs.cols + c];
          const slotId = wp?.slot?.id || `R${r + 1}C${c + 1}`;
          const om = WORKPIECE_OUTCOME_META[wp?.outcome || 'EMPTY'] || WORKPIECE_OUTCOME_META.EMPTY;
          const cell = el('button', `fh-tray-cell is-${om.tone}${wp && this.selectedWorkpieceId === wp.instanceId ? ' is-selected' : ''}`);
          cell.type = 'button';
          cell.dataset.workpieceId = wp?.instanceId || slotId;
          cell.title = wp ? `${wp.label} · ${om.label}` : `${slotId} · 空槽`;
          cell.append(
            el('span', 'fh-tray-id', slotId),
            el('span', 'fh-tray-st', om.icon),
          );
          if (wp) cell.onclick = () => onSelectWp(wp);
          grid.append(cell);
        }
      }
      wrap.append(grid);
    } else {
      const chipGrid = el('div', 'fh-wp-chip-grid');
      for (const wp of filteredWps) {
        const om = WORKPIECE_OUTCOME_META[wp.outcome] || WORKPIECE_OUTCOME_META.UNKNOWN;
        const chip = el('button', `fh-wp-chip is-${om.tone}${this.selectedWorkpieceId === wp.instanceId ? ' is-selected' : ''}`);
        chip.type = 'button';
        chip.dataset.workpieceId = wp.instanceId;
        const shortTag = wp.slot?.id || wp.instanceId;
        const reasonShort = wp.outcome === 'EXCLUDED' && wp.conditionReason
          ? ` · ${CONDITION_REASON_LABELS[wp.conditionReason] || wp.conditionReason}`
          : '';
        chip.append(
          el('span', 'fh-wp-chip-icon', om.icon),
          el('span', 'fh-wp-chip-id', `${shortTag}${reasonShort}`),
        );
        chip.onclick = () => onSelectWp(wp);
        chipGrid.append(chip);
      }
      if (!filteredWps.length) {
        chipGrid.append(el('div', 'fh-muted', '当前筛选下无工件实例'));
      }
      wrap.append(chipGrid);
    }

    return wrap;
  }

  // ── Screen 1: Clean 3-Meter Walk-By Main Production Monitor ────────────────
  renderMonitor() {
    this.monRight.replaceChildren();
    const sample = this.currentSample();
    const ev = this._evaluate(sample, this.committedConfig);
    const meta = OUTCOME_META[ev.outcome] || OUTCOME_META.FAULT;
    const cat = ev.category;
    const fs = ev.frameSummary;

    if (this.monHudPill) {
      this.monHudPill.className = `fh-mon-hud${this.autoRunning ? ' is-running' : ''}`;
      const saveStr = this.imageSaveMode === 'all' ? '全存' : '仅NG';
      const stLbl = MACHINE_STATE_META[this.machineState]?.label || this.machineState;
      const engTag = sample?.nativeVerified ? 'Rust原生' : '基准快照';
      const wpTag = fs?.isMultiWorkpiece ? ` · ${fs.totalInstances}件/帧` : '';
      this.monHudPill.textContent = `${stLbl} · ${engTag}${wpTag} · CT ${ev.cycleMs} ms · ${saveStr}`;
    }

    // 1. Giant 3-meter readable status beacon + prominent current defect badge
    const beacon = el('button', `fh-beacon is-${meta.tone}`);
    beacon.type = 'button';
    const curDefect = this._primaryDefectTag(ev);
    const shortCat = cat?.label ? cat.label.replace(/（.*）/, '') : '';
    const multiSummaryParts = fs?.isMultiWorkpiece ? [
      `${fs.okCount} OK`,
      ...(fs.ngCount ? [`${fs.ngCount} NG`] : []),
      ...(fs.faultCount ? [`${fs.faultCount} 故障`] : []),
      ...(fs.emptyCount ? [`${fs.emptyCount} 空槽`] : []),
      ...(fs.excludedCount ? [`${fs.excludedCount} 排除`] : []),
    ].join(' · ') : '';
    const primaryLine = fs?.isMultiWorkpiece
      ? `本帧 ${fs.totalInstances} 件：${multiSummaryParts}`
      : ev.outcome === 'FAULT'
        ? `执行故障 · ${ev.faultCode || 'FAULT'}`
        : ev.outcome === 'OK'
          ? (shortCat ? `${shortCat} · 合格` : '合格')
          : `当前不良：${curDefect?.label || shortCat || '产品不良'}`;
    const topReason = ev.outcome === 'NG' && ev.ngReasons?.[0]?.text
      ? ev.ngReasons[0].text
      : ev.outcome === 'FAULT'
        ? '点击查看排障指引 →'
        : (sample?.workpieceSn || '—');
    beacon.append(
      el('div', 'fh-beacon-big', meta.badge),
      el('div', `fh-beacon-sub${ev.outcome === 'NG' ? ' is-defect-pill' : ''}`, primaryLine),
      el('div', 'fh-beacon-ct', topReason),
    );
    beacon.onclick = () => {
      if (ev.outcome === 'FAULT') {
        this.activeTab = 'manual';
      } else {
        if (fs?.isMultiWorkpiece) {
          const firstBadWp = (ev.workpieceResults || []).find(w => ['NG', 'FAULT', 'UNKNOWN'].includes(w.outcome));
          if (firstBadWp) this.selectedWorkpieceId = firstBadWp.instanceId;
        }
        const firstBad = ev.checkResults.find(r => r.status === 'NG' || r.status === 'NOT_FOUND');
        if (firstBad) {
          this.selectedCheckId = firstBad.checkId;
          this.selectedInstanceId = firstBad.worstInstance?.instanceId || null;
          this.setupDetailOpen = true;
        } else {
          this.setupDetailOpen = false;
        }
        this.activeTab = 'setup';
      }
      this.render();
    };
    this.monRight.append(beacon);

    // 2. Core shift quality metrics: Defect Rate + Yield + Total + NG/Fault
    const validRuns = this.shiftStats.ok + this.shiftStats.ng;
    const ngRateNum = validRuns ? (this.shiftStats.ng / validRuns) * 100 : null;
    const ngRateStr = ngRateNum != null ? `${ngRateNum.toFixed(1)}%` : '—';
    const yieldStr = validRuns ? `${((this.shiftStats.ok / validRuns) * 100).toFixed(1)}%` : '—';
    const ngTone = ngRateNum == null ? 'neutral' : ngRateNum >= 5 ? 'ng' : ngRateNum > 0 ? 'warn' : 'ok';
    const kpi = el('div', 'fh-kpi-row-4');
    for (const [label, val, tone] of [
      ['不良率', ngRateStr, ngTone],
      ['良率', yieldStr, 'ok'],
      [fs?.isMultiWorkpiece ? '总检工件' : '总检', String(this.shiftStats.total), 'neutral'],
      ['NG / 故障', `${this.shiftStats.ng} / ${this.shiftStats.fault}`, this.shiftStats.fault ? 'fault' : this.shiftStats.ng ? 'ng' : 'neutral'],
    ]) {
      const box = el('div', `fh-kpi-card is-${tone}`);
      box.append(el('span', 'fh-kpi-val', val), el('span', 'fh-kpi-lbl', label));
      kpi.append(box);
    }
    this.monRight.append(kpi);

    // 2B. Adaptive Multi-Workpiece Map (only shown when frame has multiple independent instances!)
    const wpMap = this._buildWorkpieceNavigator(ev, {surface: 'monitor'});
    if (wpMap) this.monRight.append(wpMap);

    // 3. Clean NG Breakdown Pareto Bars + 1-tap jump to NG Wall
    const pareto = el('div', 'fh-ng-pareto');
    const paretoHead = el('div', 'fh-pareto-head');
    paretoHead.append(el('span', 'fh-pareto-title', `各 NG 占比（共 ${this.shiftStats.ng} 件）`));
    const paretoActs = el('div', 'fh-pareto-acts');
    const wallBtn = el('button', 'fh-pareto-clear', 'NG 图墙 →');
    wallBtn.type = 'button';
    wallBtn.onclick = () => {
      this.activeTab = 'replay';
      this.replaySubTab = 'ngwall';
      this.render();
    };
    const clearBtn = el('button', 'fh-pareto-clear', '清零');
    clearBtn.type = 'button';
    clearBtn.onclick = () => {
      this._resetShiftStats();
      this.render();
    };
    paretoActs.append(wallBtn, clearBtn);
    paretoHead.append(paretoActs);
    pareto.append(paretoHead);

    const ngRows = [...this.shiftStats.ngByReason.values()].sort((a, b) => b.count - a.count);
    if (!ngRows.length) {
      pareto.append(el('div', 'fh-pareto-empty', '✓ 本班次暂无不良记录'));
    } else {
      const denom = Math.max(1, this.shiftStats.ng);
      const list = el('div', 'fh-pareto-list');
      for (const item of ngRows.slice(0, 4)) {
        const pct = (item.count / denom) * 100;
        const isCurrent = curDefect?.id === item.id;
        const row = el('button', `fh-pareto-row${isCurrent ? ' is-current' : ''}`);
        row.type = 'button';
        const top = el('div', 'fh-pareto-row-top');
        top.append(
          el('span', 'fh-pareto-name', `${isCurrent ? '● ' : ''}${item.label}`),
          el('span', 'fh-pareto-stat', `${item.count} 件 · ${pct.toFixed(0)}%`),
        );
        const track = el('div', 'fh-pareto-track');
        const fill = el('div', `fh-pareto-fill${isCurrent ? ' is-current' : ''}`);
        fill.style.width = `${Math.max(4, pct)}%`;
        track.append(fill);
        row.append(top, track);
        row.onclick = () => {
          this.sampleIdx = item.sampleIdx;
          this.activeTab = 'setup';
          this.render();
        };
        list.append(row);
      }
      pareto.append(list);
    }
    this.monRight.append(pareto);

    // 4. Minimal current workpiece + detail link
    const metaRow = el('div', 'fh-mon-meta');
    metaRow.append(el('span', 'fh-mon-sn', `当前件：${sample?.workpieceSn || '—'}`));
    const detailBtn = el('button', 'fh-mon-link', '判定详情 →');
    detailBtn.type = 'button';
    detailBtn.onclick = () => {
      this.activeTab = 'setup';
      this.render();
    };
    metaRow.append(detailBtn);
    this.monRight.append(metaRow);

    // 5. Large Gloved-Touch Controls (PackML + Pure-Rust Live Execution)
    const actions = el('div', 'fh-mon-actions');
    const autoBtn = el('button', `fh-touch-btn ${this.autoRunning ? 'is-danger' : 'is-primary'}`, this.autoRunning ? '停止运行' : '启动自动运行');
    autoBtn.type = 'button';
    autoBtn.onclick = async () => {
      if (this.autoRunning) {
        clearInterval(this.autoTimer);
        this.autoRunning = false;
        await this._setMachineState('READY');
        return;
      }
      const ok = await this._setMachineState('AUTO_RUN');
      if (!ok) return;
      this.autoRunning = true;
      clearInterval(this.autoTimer);
      this.autoTimer = setInterval(async () => {
        if (this.machineState !== 'AUTO_RUN') {
          clearInterval(this.autoTimer);
          this.autoRunning = false;
          return;
        }
        this.sampleIdx = (this.sampleIdx + 1) % this.replayPool.length;
        const s = this.currentSample();
        if (this.nativeAvailable && s?.assetFilePath) {
          await this._runNativeInspect(s, {productionTrigger: true, config: this.committedConfig});
        } else {
          this._recordTelemetry(this._evaluate(s, this.committedConfig), s, this.sampleIdx);
          if (this.activeTab === 'monitor') this.render();
        }
      }, 1400);
      this.render();
    };
    const trigBtn = el('button', 'fh-touch-btn', this.nativeAvailable ? '⚡ 原生推理下一件' : '单次抓拍');
    trigBtn.type = 'button';
    trigBtn.onclick = async () => {
      this.sampleIdx = (this.sampleIdx + 1) % this.replayPool.length;
      const s = this.currentSample();
      if (this.nativeAvailable && s?.assetFilePath) {
        await this._runNativeInspect(s, {productionTrigger: this.machineState === 'AUTO_RUN', config: this.committedConfig});
      } else {
        const res = this._evaluate(s, this.committedConfig);
        this._recordTelemetry(res, s, this.sampleIdx);
        this.render();
      }
    };
    actions.append(autoBtn, trigBtn);
    this.monRight.append(actions);

    if (this.nativeAvailable) {
      const nativeRow = el('div', 'fh-mon-actions');
      const liveCurBtn = el('button', 'fh-foot-btn', '⚡ 重算当前图 (Rust)');
      const pickBmpBtn = el('button', 'fh-foot-btn', '📂 选本地 BMP 实测');
      liveCurBtn.type = pickBmpBtn.type = 'button';
      liveCurBtn.onclick = () => this._runNativeInspect(this.currentSample(), {productionTrigger: this.machineState === 'AUTO_RUN', config: this.committedConfig});
      pickBmpBtn.onclick = () => this._pickAndRunNativeBmp();
      nativeRow.append(liveCurBtn, pickBmpBtn);
      this.monRight.append(nativeRow);
    }
  }

  // ── Screen 2: WYSIWYG Recipe Setup ─────────────────────────────────────────
  renderSetupSimBar() {
    this.setupSimBar.replaceChildren();
    this.setupSimBar.append(el('span', 'fh-sim-lbl', '6 态验证场景'));
    const hasPadc = this.bundle.contracts.output.checks.some(c => c.id === 'chk_padc_normal');
    for (const [id, label] of [
      [null, '正常实算'],
      ['upstream_gate_fail', '模拟前置定位失败 (BLOCKED)'],
      ['padc_not_found', hasPadc ? '模拟 padC 未检出 (NOT_FOUND)' : '模拟特征未收敛 (NOT_FOUND)'],
      ['compute_timeout', '模拟算子超时 (FAULT)'],
    ]) {
      const b = el('button', 'fh-sim-pill', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.faultSimulation === id));
      b.onclick = () => {
        this.faultSimulation = id;
        this.render();
        if (id === 'upstream_gate_fail') {
          this.selectedCheckId = this.bundle.contracts.output.checks[0]?.id || null;
          this.canvasSetup.fit();
        }
      };
      this.setupSimBar.append(b);
    }

    const distinctCats = [...new Set(this.replayPool.map(s => s.recordedCategory).filter(Boolean))];
    if (distinctCats.length > 1) {
      this.setupSimBar.append(el('span', 'fh-sim-sep', '|'), el('span', 'fh-sim-lbl', '快跳样本'));
      for (const catId of distinctCats) {
        const count = this.replayPool.filter(s => s.recordedCategory === catId).length;
        const curCat = this.currentSample()?.recordedCategory;
        const b = el('button', 'fh-sim-pill', `${catId} (${count})`);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(curCat === catId));
        b.onclick = () => {
          const nextIdx = this.replayPool.findIndex((s, i) => i > this.sampleIdx && s.recordedCategory === catId);
          const idx = nextIdx >= 0 ? nextIdx : this.replayPool.findIndex(s => s.recordedCategory === catId);
          if (idx >= 0) {
            this.sampleIdx = idx;
            this.faultSimulation = null;
            this.render();
          }
        };
        this.setupSimBar.append(b);
      }
    }
  }

  _openToleranceKeypad(checkResults, checkIdx, boundKey) {
    const res = checkResults[checkIdx];
    if (!res) return;
    const isLsl = boundKey === 'lsl';
    const curVal = res.tolerance[boundKey];
    const defVal = res.check[boundKey];
    const selected = res.instances.find(i => i.instanceId === this.selectedInstanceId) || res.worstInstance;
    const liveVal = measurementDefinitionValid(res.check)
      ? checkMeasurementEvidence(this.currentSample(), res.check, selected)?.value : selected?.value;
    const step = res.check.stepSize ?? (res.check.scaleFactor >= 2 ? 2 : 1);
    const presets = [];
    if (isNum(defVal)) presets.push({label: `出厂默认 (${defVal})`, value: defVal});
    if (isNum(liveVal)) presets.push({label: `当前实测 (${liveVal})`, value: liveVal});
    if (isNum(curVal)) {
      presets.push({label: `${Number((curVal - step * 2).toFixed(2))}`, value: Number((curVal - step * 2).toFixed(2))});
      presets.push({label: `${Number((curVal + step * 2).toFixed(2))}`, value: Number((curVal + step * 2).toFixed(2))});
    }

    const numericChecks = checkResults
      .map((r, i) => ({r, i}))
      .filter(x => x.r.check.kind !== 'gate' && x.r.tolerance.specEnabled);
    const posInNumeric = numericChecks.findIndex(x => x.i === checkIdx);
    const prevEntry = posInNumeric > 0 ? numericChecks[posInNumeric - 1] : null;
    const nextEntry = posInNumeric >= 0 && posInNumeric < numericChecks.length - 1 ? numericChecks[posInNumeric + 1] : null;

    this.keypad.open({
      mode: 'number',
      title: `${res.check.title} · ${isLsl ? '下限 LSL' : '上限 USL'}`,
      subtitle: res.check.description || '点击确认立即重判并更新画布公差带',
      value: isNum(curVal) ? curVal : 0,
      unit: res.check.unit,
      liveValue: isNum(liveVal) ? liveVal : null,
      defaultValue: isNum(defVal) ? defVal : null,
      presets,
      onPrev: prevEntry ? () => {
        const nextBound = isNum(prevEntry.r.tolerance[boundKey]) ? boundKey : (isNum(prevEntry.r.tolerance.lsl) ? 'lsl' : 'usl');
        this.selectedCheckId = prevEntry.r.checkId;
        this.selectedInstanceId = prevEntry.r.worstInstance?.instanceId ?? null;
        this.renderSetupRight();
        this.syncCanvases(true);
        this._openToleranceKeypad(checkResults, prevEntry.i, nextBound);
      } : null,
      onNext: nextEntry ? () => {
        const nextBound = isNum(nextEntry.r.tolerance[boundKey]) ? boundKey : (isNum(nextEntry.r.tolerance.lsl) ? 'lsl' : 'usl');
        this.selectedCheckId = nextEntry.r.checkId;
        this.selectedInstanceId = nextEntry.r.worstInstance?.instanceId ?? null;
        this.renderSetupRight();
        this.syncCanvases(true);
        this._openToleranceKeypad(checkResults, nextEntry.i, nextBound);
      } : null,
      onCommit: nextVal => this._updateTolerance(res.checkId, {[boundKey]: nextVal}),
    });
  }

  renderSetupRight() {
    this.setupRight.replaceChildren();
    const sample = this.currentSample();
    const ev = this._evaluate(sample, this.draftConfig);
    const replay = runWhatIfReplay(this.bundle, this.replayPool, this.committedConfig, this.draftConfig);
    const fs = ev.frameSummary;
    const wps = ev.workpieceResults || [];
    const activeWp = this._resolveSetupWorkpiece(ev);

    // When a global frame-level FAULT / BLOCKED_UPSTREAM happens (e.g. upstream_gate_fail),
    // show the blocked check cards so engineers see the root-cause jump; for EMPTY/EXCLUDED keep [] cleanly.
    const useFrameChecksOnGlobalFault = Boolean(activeWp && activeWp.outcome === 'FAULT' && ev.outcome === 'FAULT' && !(activeWp.checkResults || []).length);
    const scopedCheckResults = activeWp
      ? (useFrameChecksOnGlobalFault ? ev.checkResults : (activeWp.checkResults || []))
      : ev.checkResults;
    const scopedReasons = activeWp ? (activeWp.ngReasons || []) : (ev.ngReasons || []);
    const outMeta = activeWp
      ? (WORKPIECE_OUTCOME_META[activeWp.outcome] || WORKPIECE_OUTCOME_META.UNKNOWN)
      : (OUTCOME_META[ev.outcome] || OUTCOME_META.FAULT);
    const cat = activeWp ? activeWp.category : ev.category;

    const head = el('div', 'fh-setup-head');

    if (fs?.isMultiWorkpiece && activeWp) {
      // Compact 1-row Template Instance Selector (handles 3, 20, or 100+ instances without crowding!)
      const tplRow = el('div', 'fh-tpl-bar');
      const curIdx = Math.max(0, wps.findIndex(w => w.instanceId === activeWp.instanceId));
      const selectWp = nextWp => {
        if (!nextWp) return;
        this.selectedWorkpieceId = nextWp.instanceId;
        this.selectedInstanceId = null;
        this.renderSetupFlowBar();
        this.renderSetupRight();
        this.syncCanvases(true);
      };

      const prevBtn = el('button', 'fh-tpl-step', '‹');
      prevBtn.type = 'button';
      prevBtn.title = '上一个工件';
      prevBtn.onclick = () => selectWp(wps[(curIdx - 1 + wps.length) % wps.length]);

      const sel = el('select', 'fh-tpl-select');
      sel.setAttribute('aria-label', '选择模板对象');
      for (const wp of wps) {
        const om = WORKPIECE_OUTCOME_META[wp.outcome] || WORKPIECE_OUTCOME_META.UNKNOWN;
        const slotPart = wp.slot?.id ? `[${wp.slot.id}] ` : '';
        const star = wp.instanceId === this.templateWorkpieceId ? '★ ' : '';
        const opt = el('option', '', `${star}${slotPart}${wp.label} · ${om.icon} ${om.short}`);
        opt.value = wp.instanceId;
        if (wp.instanceId === activeWp.instanceId) opt.selected = true;
        sel.append(opt);
      }
      sel.onchange = () => {
        const picked = wps.find(w => w.instanceId === sel.value);
        if (picked) selectWp(picked);
      };

      const nextBtn = el('button', 'fh-tpl-step', '›');
      nextBtn.type = 'button';
      nextBtn.title = '下一个工件';
      nextBtn.onclick = () => selectWp(wps[(curIdx + 1) % wps.length]);

      const isPinnedTpl = activeWp.instanceId === this.templateWorkpieceId;
      const pinTplBtn = el('button', `fh-tpl-pin${isPinnedTpl ? ' is-pinned' : ''}`, isPinnedTpl ? '★ 默认模板' : '设为模板');
      pinTplBtn.type = 'button';
      pinTplBtn.title = '将此工件指定为本配方默认模板对象（调参生效于全帧所有工件）';
      pinTplBtn.onclick = () => {
        this.templateWorkpieceId = activeWp.instanceId;
        this.renderSetupRight();
        this._toast(`已将 ${activeWp.label} 设为默认模板对象（公差/参数对全帧 ${wps.length} 件生效）`, 'ok');
      };

      tplRow.append(el('span', 'fh-tpl-lbl', '模板'), prevBtn, sel, nextBtn, pinTplBtn);
      head.append(tplRow);

      // Compact single-line verdict + frame summary + 1-click jump to abnormal instance
      const metaBar = el('div', 'fh-tpl-meta');
      const verdictPill = el('div', `fh-mini-verdict is-compact is-${outMeta.tone}`, `${outMeta.icon} ${activeWp.slot?.id || activeWp.instanceId} · ${outMeta.label}`);
      const frameSummaryText = `全帧 ${fs.okCount}/${fs.evaluatedCount} OK${fs.ngCount ? ` · ${fs.ngCount} NG` : ''}${fs.emptyCount ? ` · ${fs.emptyCount} 空` : ''}${fs.excludedCount ? ` · ${fs.excludedCount} 排` : ''}`;
      metaBar.append(verdictPill, el('span', 'fh-tpl-frame-info', frameSummaryText));
      const badWp = wps.find(w => ['NG', 'FAULT', 'UNKNOWN'].includes(w.outcome) && w.instanceId !== activeWp.instanceId);
      if (badWp) {
        const jumpBad = el('button', 'fh-inline-jump', `看异常 (${badWp.slot?.id || badWp.instanceId}) →`);
        jumpBad.type = 'button';
        jumpBad.onclick = () => selectWp(badWp);
        metaBar.append(jumpBad);
      }
      head.append(metaBar);
    } else {
      const verdictText = ev.classification?.mode === 'classification' && cat
        ? `${cat.id} · ${cat.label}  [PLC:${outMeta.badge}]`
        : `${outMeta.badge} · ${outMeta.label}`;
      const verdict = el('div', `fh-mini-verdict is-${outMeta.tone}`, verdictText);
      head.append(verdict);
    }

    const detailIdx = this.setupDetailOpen
      ? scopedCheckResults.findIndex(r => r.checkId === this.selectedCheckId)
      : -1;
    const isDetailView = detailIdx >= 0;
    if (this.setupDetailOpen && !isDetailView) this.setupDetailOpen = false;

    if (!isDetailView) {
      const filterRow = el('div', 'fh-filter-pills');
      const abnormalCount = scopedCheckResults.filter(r => ['NG', 'NOT_FOUND', 'FAULT'].includes(r.status)).length;
      const blockedCount = scopedCheckResults.filter(r => r.status === 'BLOCKED_UPSTREAM').length;
      const focusCount = scopedCheckResults.filter(r => this.focusCheckIds.has(r.checkId)).length;
      for (const [fid, label] of [
        ['all', `全部 (${scopedCheckResults.length})`],
        ['focus', `★ 关注 (${focusCount})`],
        ['abnormal', `异常 (${abnormalCount})`],
        ['blocked', `阻断 (${blockedCount})`],
      ]) {
        const b = el('button', 'fh-filter-btn', label);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(this.checkFilter === fid));
        b.onclick = () => { this.checkFilter = fid; this.renderSetupRight(); };
        filterRow.append(b);
      }
      head.append(filterRow);
    }
    this.setupRight.append(head);

    const cardsWrap = el('div', 'fh-check-list');
    const lintErrors = (this.bundle.contracts?.lintIssues || []).filter(i => i.severity === 'error');
    if (lintErrors.length) {
      const lintBox = el('div', 'fh-wp-detail-card is-fault');
      lintBox.dataset.lintBanner = 'true';
      lintBox.append(
        el('div', 'fh-wp-detail-note', `⚠ 配方视觉契约 Lint 告警 (${lintErrors.length} 项)：${lintErrors[0].message}`),
      );
      cardsWrap.append(lintBox);
    }
    const tunableByPath = new Map((this.bundle.contracts.tunableParams || []).map(t => [t.paramPath, t]));

    const buildCheckCard = (res, resIdx, {detail = false} = {}) => {
      const isChild = res.check.dependsOnNodeIds?.length > 0;
      const isFocused = this.focusCheckIds.has(res.checkId);
      const sm = STATE_META[res.status] || STATE_META.MONITOR;
      const limitBadge = formatLimitSpec(res.tolerance, res.check.unit);

      const card = el('article', [
        'fh-check-card',
        `is-${sm.tone}`,
        isChild ? 'is-dependent' : 'is-gate',
        detail ? 'is-expanded is-detail-view' : '',
      ].filter(Boolean).join(' '));
      card.dataset.checkId = res.checkId;

      const headRow = el('div', 'fh-check-head-wrap');
      const headerBtn = el('button', 'fh-check-head');
      headerBtn.type = 'button';
      const left = el('div', 'fh-check-head-left');
      left.append(
        el('span', `fh-st-badge is-${sm.tone}`, sm.icon),
        el('div', 'fh-check-titles', ''),
      );
      const titles = left.lastChild;
      const subText = res.status === 'BLOCKED_UPSTREAM'
        ? `未计算 · 前置阻断：${res.blockedBy?.title}`
        : res.instances.length > 1
          ? `${res.instances.length} 项 · 最差 [${res.worstInstance?.label || '—'}] · 限值 ${limitBadge}`
          : `限值 ${limitBadge}`;
      titles.append(
        el('strong', 'fh-check-title', res.check.title),
        el('span', 'fh-check-sub', subText),
      );
      const rightWrap = el('div', 'fh-check-head-right');
      rightWrap.append(el('span', `fh-check-val is-${sm.tone}`, res.status === 'BLOCKED_UPSTREAM' ? '未计算' : res.summaryText));
      if (!detail) rightWrap.append(el('span', 'fh-check-chevron', '›'));
      headerBtn.append(left, rightWrap);
      if (!detail) {
        headerBtn.onclick = () => {
          this.selectedCheckId = res.checkId;
          this.selectedInstanceId = res.worstInstance?.instanceId || null;
          this.setupDetailOpen = true;
          this.renderSetupRight();
          this.syncCanvases(true);
        };
      }

      const pinBtn = el('button', `fh-focus-pin${isFocused ? ' is-pinned' : ''}`, isFocused ? '★' : '☆');
      pinBtn.type = 'button';
      pinBtn.title = isFocused ? '取消关注项' : '设为关注项';
      pinBtn.onclick = () => {
        if (this.focusCheckIds.has(res.checkId)) this.focusCheckIds.delete(res.checkId);
        else this.focusCheckIds.add(res.checkId);
        this.renderSetupRight();
      };

      headRow.append(headerBtn, pinBtn);
      card.append(headRow);

      if (res.status !== 'BLOCKED_UPSTREAM' && res.status !== 'FAULT' && res.check.kind !== 'gate'
        && res.tolerance.specEnabled && (isNum(res.tolerance.lsl) || isNum(res.tolerance.usl))
        && isNum(res.worstInstance?.value)) {
        card.append(this._buildGaugeBar(res.worstInstance.value, res.tolerance.lsl, res.tolerance.usl, res.status, res.check.unit));
      }

      if (res.status === 'BLOCKED_UPSTREAM' && res.blockedBy) {
        const blockBar = el('div', 'fh-blocked-bar');
        blockBar.append(el('span', '', `因前置「${res.blockedBy.title}」未通过，本项未执行（绝不填 0）`));
        const jumpBtn = el('button', 'fh-inline-jump', '查看根因 →');
        jumpBtn.type = 'button';
        jumpBtn.onclick = () => {
          const gateCheck = ev.checkResults.find(c => c.check.nodeId === res.blockedBy.nodeId);
          this.selectedCheckId = gateCheck?.checkId || null;
          this.selectedInstanceId = null;
          this.setupDetailOpen = Boolean(this.selectedCheckId);
          this.renderSetupRight();
          this.syncCanvases(true);
        };
        blockBar.append(jumpBtn);
        card.append(blockBar);
      }

      if (detail) {
        const body = el('div', 'fh-check-body');
        const sample = this.currentSample();
        const evidence = sample?.stepEvidence?.[res.check.nodeId];
        const visual = el('section', 'fh-step-evidence');
        visual.dataset.nodeId = res.check.nodeId || '';
        visual.dataset.imageId = sample?.id || '';
        visual.dataset.runId = evidence?.runId || '';
        visual.append(el('strong', '', `当前样本 ${sample?.name || sample?.id || '—'} · 步骤 ${res.check.nodeId || '—'}`));
        const boundMeasurement = measurementDefinitionValid(res.check);
        const selected = res.instances.find(i => i.instanceId === this.selectedInstanceId) || res.worstInstance;
        const measurement = boundMeasurement ? checkMeasurementEvidence(sample, res.check, selected) : null;
        visual.append(el('div', '', `运行 ${evidence?.runId || '旧模板未记录运行 ID'} · ${boundMeasurement ? selected?.status || res.status : res.status}`));
        const linkedIds = new Set(res.instances.flatMap(i => [i.overlayId, i.datumOverlayId]).filter(Boolean));
        const geometries = boundMeasurement ? (measurement ? measurementOverlays(measurement) : []) : (sample?.overlays || []).filter(o =>
          (linkedIds.has(o.id) || o.checkId === res.checkId)
          && (!activeWp || o.workpieceId === activeWp.instanceId)
          && resultGeometryPoints(o.geometry).length > 0);
        if (geometries.length && !['BLOCKED_UPSTREAM', 'FAULT', 'NOT_FOUND'].includes(boundMeasurement ? selected?.status : res.status)) {
          visual.append(el('div', '', measurement
            ? `${measurement.label || selected.label} · ${measurement.value} ${measurement.unit} · ${formatLimitSpec(res.tolerance, res.check.unit)} · ${selected.status} · ${geometries.map(o => o.label).join(' / ')}`
            : `原图叠加目标：${geometries.map(o => o.label || o.id).join(' · ')}；点击下方目标可在左图核对`));
          if (sample.imageUrl && sample.width > 0 && sample.height > 0) {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', `0 0 ${sample.width} ${sample.height}`);
            svg.setAttribute('aria-label', '当前步骤目标与原图');
            svg.style.cssText = 'width:100%;max-height:280px;background:#111';
            const source = document.createElementNS(svg.namespaceURI, 'image');
            source.setAttribute('href', sample.imageUrl);
            source.setAttribute('width', sample.width);
            source.setAttribute('height', sample.height);
            svg.append(source);
            for (const geometry of geometries) {
              const points = resultGeometryPoints(geometry.geometry);
              const target = boundMeasurement ? selected : res.instances.find(i => i.overlayId === geometry.id || i.datumOverlayId === geometry.id);
              const picked = target?.instanceId === this.selectedInstanceId;
              const circle = measurement && geometry.type === 'circle';
              const path = document.createElementNS(svg.namespaceURI, circle ? 'circle' : geometry.closed ? 'polygon' : 'polyline');
              if (circle) {
                path.setAttribute('cx', geometry.geometry.center.x);
                path.setAttribute('cy', geometry.geometry.center.y);
                path.setAttribute('r', geometry.geometry.radius);
              } else path.setAttribute('points', points.map(p => `${p.x},${p.y}`).join(' '));
              path.setAttribute('fill', 'none');
              path.setAttribute('stroke', geometry.role === 'source' ? '#f59e0b' : picked || measurement ? '#38bdf8' : '#f59e0b');
              if (geometry.role === 'source') path.setAttribute('stroke-dasharray', '4 3');
              path.setAttribute('stroke-width', '2');
              path.setAttribute('vector-effect', 'non-scaling-stroke');
              path.dataset.overlayId = geometry.id;
              if (measurement) {
                path.dataset.evidenceRole = geometry.role;
                path.dataset.targetId = measurement.targetId;
                path.dataset.objectId = measurement.objectId;
                path.dataset.runId = measurement.runId;
                svg.append(path);
                continue;
              }
              const label = document.createElementNS(svg.namespaceURI, 'text');
              label.setAttribute('x', points[0].x);
              label.setAttribute('y', points[0].y);
              label.setAttribute('fill', '#fff');
              label.setAttribute('font-size', Math.max(sample.width, sample.height) / 45);
              label.textContent = `${target?.label || geometry.label || geometry.id}${target ? ` · ${target.value ?? '—'} ${res.check.unit || ''} · ${target.status}` : ''}`;
              svg.append(path, label);
            }
            visual.append(svg);
          }
        } else {
          visual.append(el('div', '', boundMeasurement
            ? `${selected?.status || res.status} · 缺少当前目标的可校验量测证据（量测几何、计算来源或运行绑定不完整）`
            : `${res.status} · 本步骤没有可核对的当前目标几何`));
        }
        if (evidence) {
          const raw = el('details');
          raw.append(el('summary', '', '本步骤真实输出'), el('pre', '', JSON.stringify(evidence.result ?? null, null, 2)));
          visual.append(raw);
        }
        body.append(visual);

        if (res.instances.length > 0 && res.status !== 'BLOCKED_UPSTREAM') {
          const instWrap = el('div', res.instances.length > 1 ? 'fh-inst-pills' : 'fh-inst-list');
          for (const inst of res.instances) {
            const ism = STATE_META[inst.status] || STATE_META.MONITOR;
            const row = el('button', `fh-inst-row is-${ism.tone}${this.selectedInstanceId === inst.instanceId ? ' is-picked' : ''}`);
            row.type = 'button';
            row.dataset.instanceId = inst.instanceId;
            const u = res.check.unit ? ` ${res.check.unit}` : '';
            const valLabel = inst.status === 'NOT_FOUND'
              ? `未检出 (${inst.evidence || '无目标'})`
              : inst.status === 'NG'
                ? `${inst.value}${u} (${inst.delta > 0 ? `+${inst.delta}↑` : `${inst.delta}↓`})`
                : `${inst.value ?? '—'}${u}`;
            const labelWrap = el('div', 'fh-inst-name-wrap');
            labelWrap.append(el('span', 'fh-inst-name', inst.label));
            if (inst.evidence && inst.status !== 'NOT_FOUND') {
              labelWrap.append(el('span', 'fh-inst-ev', inst.evidence));
            }
            row.append(
              el('span', `fh-st-dot is-${ism.tone}`),
              labelWrap,
              el('span', `fh-inst-val is-${ism.tone}`, valLabel),
            );
            row.onclick = () => {
              this.selectedInstanceId = inst.instanceId;
              this.renderSetupRight();
              this.syncCanvases(true);
            };
            instWrap.append(row);
          }
          body.append(instWrap);
        }

        if (res.check.kind !== 'gate') {
          const tolBox = el('div', 'fh-editor-box');
          const tolHead = el('div', 'fh-editor-head');
          tolHead.append(el('span', 'fh-editor-title', '上下限公差（点数值呼出触控键盘 · 零重算）'));
          const toggleBtn = el('button', `fh-toggle-pill ${res.tolerance.specEnabled ? 'is-on' : ''}`, res.tolerance.specEnabled ? '已启用判 NG' : '仅监控（不判 NG）');
          toggleBtn.type = 'button';
          toggleBtn.onclick = () => {
            this._updateTolerance(res.checkId, {specEnabled: !res.tolerance.specEnabled});
          };
          tolHead.append(toggleBtn);
          tolBox.append(tolHead);

          if (res.tolerance.specEnabled) {
            const step = res.check.stepSize ?? (res.check.scaleFactor >= 2 ? 2 : 1);
            const hasLsl = isNum(res.tolerance.lsl);
            const hasUsl = isNum(res.tolerance.usl);
            const grid = el('div', `fh-stepper-grid${(hasLsl && !hasUsl) || (!hasLsl && hasUsl) ? ' is-single' : ''}`);
            if (hasLsl || !hasUsl) {
              grid.append(this._buildStepper(
                `下限 LSL (${res.check.unit})`,
                res.tolerance.lsl,
                step,
                v => this._updateTolerance(res.checkId, {lsl: v}),
                () => this._openToleranceKeypad(scopedCheckResults, resIdx, 'lsl'),
              ));
            }
            if (hasUsl) {
              grid.append(this._buildStepper(
                `上限 USL (${res.check.unit})`,
                res.tolerance.usl,
                step,
                v => this._updateTolerance(res.checkId, {usl: v}),
                () => this._openToleranceKeypad(scopedCheckResults, resIdx, 'usl'),
              ));
            }
            tolBox.append(grid);
          }
          if (replay.matrix.okToNg || replay.matrix.ngToOk || replay.matrix.categoryChanged
            || (fs?.isMultiWorkpiece && (replay.instanceMatrix?.okToNg || replay.instanceMatrix?.ngToOk))) {
            const impactText = fs?.isMultiWorkpiece
              ? `实时回测预估（${replay.instanceMatrix.totalInstances} 件独立工件 / ${replay.total} 帧）：工件 OK→NG ${replay.instanceMatrix.okToNg} · NG→OK ${replay.instanceMatrix.ngToOk}`
              : `实时回测预估（${replay.total} 张实采图）：OK→NG 误剔 ${replay.matrix.okToNg} · NG→OK 漏检 ${replay.matrix.ngToOk} · 分类变动 ${replay.matrix.categoryChanged}`;
            tolBox.append(el('div', 'fh-impact-note', impactText));
          }
          body.append(tolBox);
        }

        const linkedTunables = (res.check.tunableParamPaths || []).map(p => tunableByPath.get(p)).filter(Boolean);
        if (linkedTunables.length) {
          const tunBox = el('div', 'fh-editor-box');
          tunBox.append(el('div', 'fh-editor-title', '现场白名单算法参数（调节实时重算图像轮廓 · 点数值呼出键盘）'));
          for (const t of linkedTunables) {
            const getCurVal = () => this.draftConfig.paramOverrides[t.paramPath] ?? t.defaultValue;
            const val = getCurVal();
            const row = el('div', 'fh-tunable-item');
            const top = el('div', 'fh-tunable-top');
            const formatValBtn = v => `${v} ${t.unit || ''}  [${t.min}..${t.max}] ⌨`;
            const valBtn = el('button', 'fh-tunable-val-btn', formatValBtn(val));
            valBtn.type = 'button';
            const slider = el('input', 'fh-slider');
            const applyVal = (next, {fromSliderDrag = false} = {}) => {
              const clamped = Math.max(t.min, Math.min(t.max, Number(next.toFixed(3))));
              if (clamped === t.defaultValue) {
                delete this.draftConfig.paramOverrides[t.paramPath];
              } else {
                this.draftConfig.paramOverrides[t.paramPath] = clamped;
              }
              if (t.linkedCheckId && t.toleranceBound && this.draftConfig.tolerances[t.linkedCheckId]) {
                delete this.draftConfig.tolerances[t.linkedCheckId][t.toleranceBound];
              }
              this.activeTunableParam = t;
              valBtn.textContent = formatValBtn(clamped);
              slider.value = String(clamped);
              if (fromSliderDrag) {
                // Keep slider mounted during drag for silky 60fps real-pixel threshold preview!
                this.syncCanvases(false);
                this.renderSetupFooter();
                this._scheduleLiveParamPreview(t, {immediate: false});
              } else {
                this.renderSetupFlowBar();
                this.renderSetupRight();
                this.renderSetupFooter();
                this.syncCanvases(false);
                this._scheduleLiveParamPreview(t, {immediate: true});
              }
            };
            valBtn.onclick = () => this.keypad.open({
              mode: 'number',
              title: t.label,
              subtitle: t.tuningHint || '',
              value: getCurVal(),
              defaultValue: t.defaultValue,
              min: t.min,
              max: t.max,
              unit: t.unit,
              presets: [{label: `出厂默认 (${t.defaultValue})`, value: t.defaultValue}],
              onCommit: v => applyVal(v, {fromSliderDrag: false}),
            });
            top.append(el('strong', '', t.label), valBtn);
            const ctrl = el('div', 'fh-tunable-ctrl');
            const minus = el('button', 'fh-step-btn', '−');
            slider.type = 'range';
            slider.min = String(t.min);
            slider.max = String(t.max);
            slider.step = String(t.step);
            slider.value = String(val);
            const plus = el('button', 'fh-step-btn', '+');
            minus.type = plus.type = 'button';
            minus.onclick = () => applyVal(getCurVal() - t.step, {fromSliderDrag: false});
            plus.onclick = () => applyVal(getCurVal() + t.step, {fromSliderDrag: false});
            slider.oninput = () => applyVal(Number(slider.value), {fromSliderDrag: true});
            slider.onchange = () => applyVal(Number(slider.value), {fromSliderDrag: false});
            ctrl.append(minus, slider, plus);
            row.append(top, ctrl, el('div', 'fh-tunable-hint', t.tuningHint || ''));
            tunBox.append(row);
          }
          body.append(tunBox);
        }

        if (res.check.description) {
          body.append(el('p', 'fh-check-desc', `规格说明：${res.check.description}`));
        }
        card.append(body);
      }

      return card;
    };

    if (isDetailView) {
      // ── Level 2: Dedicated Single-Check Touch Editor (zero stacked cards) ──
      const nav = el('div', 'fh-detail-nav');
      const backBtn = el('button', 'fh-detail-back', `‹ 全部检测项 (${scopedCheckResults.length})`);
      backBtn.type = 'button';
      backBtn.onclick = () => {
        this.setupDetailOpen = false;
        this.renderSetupRight();
      };
      const pager = el('div', 'fh-detail-pager');
      const prevBtn = el('button', 'fh-detail-page-btn', '‹ 上一项');
      const nextBtn = el('button', 'fh-detail-page-btn', '下一项 ›');
      prevBtn.type = nextBtn.type = 'button';
      prevBtn.disabled = detailIdx <= 0;
      nextBtn.disabled = detailIdx >= scopedCheckResults.length - 1;
      prevBtn.onclick = () => {
        if (detailIdx <= 0) return;
        const target = scopedCheckResults[detailIdx - 1];
        this.selectedCheckId = target.checkId;
        this.selectedInstanceId = target.worstInstance?.instanceId || null;
        this.renderSetupRight();
        this.syncCanvases(true);
      };
      nextBtn.onclick = () => {
        if (detailIdx >= scopedCheckResults.length - 1) return;
        const target = scopedCheckResults[detailIdx + 1];
        this.selectedCheckId = target.checkId;
        this.selectedInstanceId = target.worstInstance?.instanceId || null;
        this.renderSetupRight();
        this.syncCanvases(true);
      };
      pager.append(prevBtn, nextBtn);
      nav.append(backBtn, pager);
      cardsWrap.append(nav);

      cardsWrap.append(buildCheckCard(scopedCheckResults[detailIdx], detailIdx, {detail: true}));
      this.setupRight.append(cardsWrap);
      return;
    }

    // ── Level 1: Spacious Master Check List (zero inline editors, tap any item to edit) ──
    if (activeWp && (['EMPTY', 'EXCLUDED', 'FAULT'].includes(activeWp.outcome) || (activeWp.pose && Number.isFinite(activeWp.pose.x)))) {
      const wpBanner = el('div', `fh-wp-detail-card is-${outMeta.tone}`);
      if (activeWp.outcome === 'EMPTY') {
        wpBanner.append(el('div', 'fh-wp-detail-note', `○ ${activeWp.label} 为空槽位（EMPTY）— 不计入良率与 NG，请在上方切换一颗非空工件作为模板对象。`));
      } else if (activeWp.outcome === 'EXCLUDED') {
        const rZh = CONDITION_REASON_LABELS[activeWp.conditionReason] || activeWp.conditionReason || '不可评估';
        wpBanner.append(el('div', 'fh-wp-detail-note', `◌ ${activeWp.label} 不可评估：${rZh} (${activeWp.conditionReason || 'NOT_EVALUABLE'}) — 已排除出良率统计，不计为产品 NG 或 FAULT。`));
      } else if (activeWp.outcome === 'FAULT') {
        wpBanner.append(el('div', 'fh-wp-detail-note', `⚡ ${activeWp.label} 异常 (${activeWp.faultCode || 'V-INST-FAULT'}) — 单件隔离，不影响同帧其余工件。`));
      }
      if (activeWp.pose && Number.isFinite(activeWp.pose.x) && Number.isFinite(activeWp.pose.y)) {
        const thetaStr = Number.isFinite(activeWp.pose.thetaDeg) ? `, θ=${activeWp.pose.thetaDeg.toFixed(1)}°` : '';
        wpBanner.append(el('div', 'fh-wp-pose-line', `引导位姿：x=${activeWp.pose.x.toFixed(1)}, y=${activeWp.pose.y.toFixed(1)}${thetaStr} (${activeWp.pose.unit})`));
      }
      cardsWrap.append(wpBanner);
    } else if (activeWp) {
      cardsWrap.append(el('div', 'fh-tpl-scope-hint', `已锁定模板件「${activeWp.slot?.id || activeWp.instanceId}」（调参对全帧 ${wps.length} 件生效）· 点任一检测项进入单项触控调参`));
    }

    if (scopedReasons.length) {
      const reasonBox = el('div', 'fh-ng-reasons');
      reasonBox.append(el('div', 'fh-ng-reasons-title', activeWp ? `${activeWp.slot?.id || activeWp.instanceId} 判别依据` : '判别依据（点击直达单项调参）'));
      for (const item of scopedReasons) {
        const btn = el('button', `fh-ng-reason-item is-${(STATE_META[item.status]?.tone) || 'ng'}`);
        btn.type = 'button';
        btn.textContent = `${STATE_META[item.status]?.icon || '✕'} ${item.text}`;
        btn.onclick = () => {
          if (item.checkId) {
            this.selectedCheckId = item.checkId;
            const res = scopedCheckResults.find(r => r.checkId === item.checkId);
            this.selectedInstanceId = res?.worstInstance?.instanceId || null;
            this.setupDetailOpen = true;
          }
          this.renderSetupRight();
          this.syncCanvases(true);
        };
        reasonBox.append(btn);
      }
      cardsWrap.append(reasonBox);
    }

    scopedCheckResults.forEach((res, resIdx) => {
      if (this.checkFilter === 'focus' && !this.focusCheckIds.has(res.checkId)) return;
      if (this.checkFilter === 'abnormal' && !['NG', 'NOT_FOUND', 'FAULT'].includes(res.status)) return;
      if (this.checkFilter === 'blocked' && res.status !== 'BLOCKED_UPSTREAM') return;
      cardsWrap.append(buildCheckCard(res, resIdx, {detail: false}));
    });
    this.setupRight.append(cardsWrap);
  }

  _buildGaugeBar(val, lsl, usl, status, unit = '') {
    const hasLsl = isNum(lsl);
    const hasUsl = isNum(usl);
    const u = unit ? ` ${unit}` : '';
    const wrap = el('div', 'fh-gauge');
    const track = el('div', 'fh-gauge-track');
    const safe = el('div', 'fh-gauge-safe');
    const dot = el('span', `fh-gauge-dot is-${status === 'NG' ? 'ng' : 'pass'}`);
    const labels = el('div', 'fh-gauge-labels');

    if (hasLsl && hasUsl) {
      const span = Math.max(1e-6, usl - lsl);
      const pad = span * 0.35;
      const min = lsl - pad, max = usl + pad;
      const pct = v => Math.max(2, Math.min(98, ((v - min) / (max - min)) * 100));
      safe.style.left = `${pct(lsl)}%`;
      safe.style.width = `${Math.max(4, pct(usl) - pct(lsl))}%`;
      dot.style.left = `${pct(val)}%`;
      labels.append(el('span', '', `下限 ${lsl}${u}`), el('span', '', `实测 ${val}${u}`), el('span', '', `上限 ${usl}${u}`));
    } else if (hasLsl) {
      const min = Math.min(val, lsl) - Math.max(10, Math.abs(lsl) * 0.5);
      const max = Math.max(val, lsl) + Math.max(15, Math.abs(lsl) * 0.8);
      const pct = v => Math.max(2, Math.min(98, ((v - min) / Math.max(1e-6, max - min)) * 100));
      const cut = pct(lsl);
      safe.style.left = `${cut}%`;
      safe.style.width = `${Math.max(4, 100 - cut)}%`;
      dot.style.left = `${pct(val)}%`;
      const mark = el('span', 'fh-gauge-mark');
      mark.style.left = `${cut}%`;
      track.append(mark);
      labels.append(el('span', '', `NG (< ${lsl}${u})`), el('span', '', `下限 ≥ ${lsl}${u}`), el('span', '', `实测 ${val}${u}`));
    } else if (hasUsl) {
      const min = Math.min(0, val, usl - Math.max(5, Math.abs(usl) * 0.5));
      const max = Math.max(val, usl) + Math.max(5, Math.abs(usl) * 0.5);
      const pct = v => Math.max(2, Math.min(98, ((v - min) / Math.max(1e-6, max - min)) * 100));
      const cut = pct(usl);
      safe.style.left = '0%';
      safe.style.width = `${Math.max(4, cut)}%`;
      dot.style.left = `${pct(val)}%`;
      const mark = el('span', 'fh-gauge-mark');
      mark.style.left = `${cut}%`;
      track.append(mark);
      labels.append(el('span', '', `实测 ${val}${u}`), el('span', '', `上限 ≤ ${usl}${u}`), el('span', '', `NG (> ${usl}${u})`));
    }

    track.append(safe, dot);
    wrap.append(track, labels);
    return wrap;
  }

  _buildStepper(label, value, step, onChange, onTapValue = null) {
    const box = el('div', 'fh-stepper');
    box.append(el('span', 'fh-stepper-lbl', label));
    const row = el('div', 'fh-stepper-row');
    const minus = el('button', 'fh-step-btn', '−');
    const readout = el('button', 'fh-stepper-val-btn', Number.isFinite(value) ? String(value) : '—');
    const plus = el('button', 'fh-step-btn', '+');
    minus.type = readout.type = plus.type = 'button';
    minus.onclick = () => onChange(Number(((value ?? 0) - step).toFixed(2)));
    plus.onclick = () => onChange(Number(((value ?? 0) + step).toFixed(2)));
    readout.onclick = () => onTapValue?.();
    row.append(minus, readout, plus);
    box.append(row);
    return box;
  }

  _updateTolerance(checkId, patch) {
    const baseCheck = this.bundle.contracts.output.checks.find(c => c.id === checkId);
    const cur = this.draftConfig.tolerances[checkId] || {
      specEnabled: baseCheck?.specEnabled ?? false,
      lsl: baseCheck?.lsl ?? null,
      usl: baseCheck?.usl ?? null,
    };
    this.draftConfig.tolerances[checkId] = {...cur, ...patch};
    this.renderSetupFlowBar();
    this.renderSetupRight();
    this.renderSetupFooter();
    this.syncCanvases(false);
  }

  async _commitDraftConfig({forceOverride = false} = {}) {
    const measurementError = lintFactoryBundle(this.bundle).find(i => i.code.startsWith('MEASUREMENT_') && i.severity === 'error');
    if (measurementError) {
      this._toast(`发布门禁拦截：${measurementError.message}`, 'error');
      return false;
    }
    const replay = runWhatIfReplay(this.bundle, this.replayPool, this.committedConfig, this.draftConfig);
    const gate = evaluateReleaseGate(replay, this.releaseGatePolicy);
    if (!gate.passed && !forceOverride) {
      this.activeTab = 'replay';
      this.replaySubTab = 'gate';
      this.render();
      this._toast(`发布门禁拦截：${gate.violations[0]}（请先在回测页核对）`, 'error');
      return false;
    }
    if (this.nativeAvailable) {
      try {
        const resp = await nativeFactoryBridge.commitOverrides(this.bundle.manifest.bundleId, this.draftConfig);
        if (resp?.status) this._applyNativeStatus(resp.status);
      } catch (err) {
        this._toast(String(err?.message || err), 'error');
        if (String(err).includes('权限不足')) this._openAuthModal();
        return false;
      }
    }
    this.committedConfig = JSON.parse(JSON.stringify(this.draftConfig));
    const curSample = this.currentSample();
    if (curSample && curSample._baselineSnapshot && curSample.liveParamKey) {
      curSample._baselineSnapshot = {
        overlays: curSample.overlays,
        valuesByCheck: curSample.valuesByCheck,
        workpieces: curSample.workpieces,
        cycleMs: curSample.cycleMs,
        recordedCategory: curSample.recordedCategory,
      };
    }
    this.paramPreviewState = null;
    this._logAudit(
      forceOverride ? 'PARAM_OVERRIDE_GATE' : 'PARAM_CHANGED',
      forceOverride ? `工艺员强制放行门禁并应用配置（${gate.violations.join('；')}）` : '通过发布门禁并应用白名单/公差更新',
      ROLE_LABELS[this.authSession?.role] || '工艺员',
    );
    this.render();
    this._toast(forceOverride ? '已强制放行并写入落盘字段级审计' : '配置已通过门禁生效并写入落盘字段级审计', 'ok');
    return true;
  }

  renderSetupFooter() {
    this.setupFooter.replaceChildren();
    const sample = this.currentSample();
    const dirty = this._hasUnappliedChanges();
    const replay = dirty ? runWhatIfReplay(this.bundle, this.replayPool, this.committedConfig, this.draftConfig) : null;
    const gate = replay ? evaluateReleaseGate(replay, this.releaseGatePolicy) : {passed: true};

    const nav = el('div', 'fh-sample-nav');
    const prev = el('button', 'fh-foot-btn', '‹ 上一样本');
    const recTag = sample?.recordedCategory ? ` [${sample.recordedCategory}]` : '';
    const info = el('span', 'fh-sample-info', `样本 ${this.sampleIdx + 1}/${this.replayPool.length} · ${sample?.name || '—'}${recTag}`);
    const next = el('button', 'fh-foot-btn', '下一样本 ›');
    prev.type = next.type = 'button';
    const switchSample = delta => {
      this.sampleIdx = (this.sampleIdx + delta + this.replayPool.length) % this.replayPool.length;
      this.render();
      if (this._hasActiveParamOverrides()) {
        this._scheduleLiveParamPreview(this.activeTunableParam, {immediate: true});
      }
    };
    prev.onclick = () => switchSample(-1);
    next.onclick = () => switchSample(+1);
    nav.append(prev, info, next);

    const acts = el('div', 'fh-foot-actions');
    if (this.nativeAvailable) {
      const runRustBtn = el('button', 'fh-foot-btn', '⚡ 用当前草案纯原生实算');
      runRustBtn.type = 'button';
      runRustBtn.onclick = () => this._runNativeInspect(this.currentSample(), {productionTrigger: false, config: this.draftConfig});
      acts.append(runRustBtn);
    }
    const replayBtn = el('button', 'fh-foot-btn', '回测 & SPC');
    const resetBtn = el('button', 'fh-foot-btn', '恢复出厂');
    const applyLabel = !dirty ? '当前已同步' : gate.passed ? '应用生效 (通过门禁)' : '门禁拦截 · 查看回测';
    const applyBtn = el('button', `fh-foot-btn is-apply${dirty ? (gate.passed ? ' is-dirty' : ' is-gate-blocked') : ''}`, applyLabel);
    for (const b of [replayBtn, resetBtn, applyBtn]) b.type = 'button';
    replayBtn.onclick = () => { this.activeTab = 'replay'; this.render(); };
    resetBtn.onclick = () => {
      this._cancelPendingPreview();
      for (const s of this.replayPool) this._restoreSampleBaseline(s);
      this.draftConfig = {tolerances: {}, paramOverrides: {}};
      this.activeTunableParam = null;
      this.showOperatorRaster = false;
      this.paramPreviewState = null;
      this.faultSimulation = null;
      this.render();
      this._toast('已恢复配方出厂默认值与原始轮廓', 'info');
    };
    applyBtn.disabled = !dirty;
    applyBtn.onclick = () => this._commitDraftConfig({forceOverride: false});
    acts.append(replayBtn, resetBtn, applyBtn);
    this.setupFooter.append(nav, acts);
  }

  // ── Screen 3: Replay Release Gate + Scientific SPC + NG Review Wall ────────
  renderReplay() {
    this.paneReplay.replaceChildren();
    const wrap = el('div', 'fh-scroll-doc');

    // Sub-navigation tabs
    const subNav = el('div', 'fh-sub-tabs');
    for (const [id, label] of [
      ['gate', '发布回测 & 门禁'],
      ['spc', 'SPC 过程能力 & 趋势预警'],
      ['ngwall', 'NG 复核图墙'],
    ]) {
      const b = el('button', 'fh-sub-tab', label);
      b.type = 'button';
      b.dataset.subtab = id;
      b.setAttribute('aria-selected', String(this.replaySubTab === id));
      b.onclick = () => { this.replaySubTab = id; this.renderReplay(); };
      subNav.append(b);
    }
    wrap.append(subNav);

    if (this.replaySubTab === 'spc') this._renderSpcSubView(wrap);
    else if (this.replaySubTab === 'ngwall') this._renderNgWallSubView(wrap);
    else this._renderReleaseGateSubView(wrap);

    this.paneReplay.append(wrap);
  }

  _renderReleaseGateSubView(wrap) {
    const replay = runWhatIfReplay(this.bundle, this.replayPool, this.committedConfig, this.draftConfig);
    const gate = evaluateReleaseGate(replay, this.releaseGatePolicy);
    const dirty = this._hasUnappliedChanges();

    const head = el('div', 'fh-doc-head');
    head.append(
      el('h2', '', '调参发布回测 & CI/CD 验收门禁（物理隔离 PLC）'),
      el('p', '', '基于配方绑定的验收门禁自动拦截高风险变更（尤其是 NG→OK 漏检放行），确认安全后方可下发产线。'),
    );
    wrap.append(head);

    // Live Release Gate Status Banner
    const gateBanner = el('div', `fh-gate-banner is-${gate.passed ? 'ok' : 'ng'}`);
    gateBanner.append(el('strong', '', `${gate.passed ? '✓' : '✕'} ${gate.summary}`));
    if (dirty) {
      const act = el('button', `fh-inline-jump${gate.passed ? '' : ' is-danger'}`, gate.passed ? '确认应用生效' : '工艺员强制放行并记录审计');
      act.type = 'button';
      act.onclick = () => this._commitDraftConfig({forceOverride: !gate.passed});
      gateBanner.append(act);
    }
    wrap.append(gateBanner);

    // Configurable Recipe Gate Criteria (editable via touch keypad!)
    const polSec = el('section', 'fh-doc-sec');
    polSec.append(el('h3', '', '配方绑定发布门禁阈值（点数值修改）'));
    const polGrid = el('div', 'fh-policy-grid');
    for (const [key, label] of [
      ['maxNgToOk', '允许漏检放行 (NG→OK)'],
      ['maxOkToNg', '允许新增误剔 (OK→NG)'],
      ['maxCategoryChanges', '允许分类变动数'],
      ['maxToFault', '允许新增 FAULT'],
    ]) {
      const card = el('button', 'fh-policy-card');
      card.type = 'button';
      card.append(el('span', 'fh-policy-lbl', label), el('strong', 'fh-policy-val', `≤ ${this.releaseGatePolicy[key]} 件`));
      card.onclick = () => this.keypad.open({
        mode: 'number',
        allowNegative: false,
        allowDecimal: false,
        title: label,
        subtitle: '超过该数量将在「应用生效」时触发发布门禁拦截',
        value: this.releaseGatePolicy[key],
        min: 0,
        max: 50,
        unit: '件',
        presets: [{label: '严格 0 件', value: 0}, {label: '1 件', value: 1}, {label: '3 件', value: 3}],
        onCommit: v => { this.releaseGatePolicy[key] = Math.round(v); this.renderReplay(); },
      });
      polGrid.append(card);
    }
    polSec.append(polGrid);
    wrap.append(polSec);

    const mGrid = el('div', 'fh-matrix-grid');
    for (const [label, val, tone] of [
      ['保持 OK', String(replay.matrix.okToOk), 'ok'],
      ['OK → NG（新增误剔）', String(replay.matrix.okToNg), replay.matrix.okToNg ? 'warn' : 'neutral'],
      ['NG → OK（潜在漏检）', String(replay.matrix.ngToOk), replay.matrix.ngToOk ? 'ng' : 'neutral'],
      ['保持 NG', String(replay.matrix.ngToNg), 'neutral'],
      ['新增 FAULT', String(replay.matrix.toFault), replay.matrix.toFault ? 'fault' : 'neutral'],
    ]) {
      const box = el('div', `fh-kpi-card is-${tone}`);
      box.append(el('span', 'fh-kpi-val', val), el('span', 'fh-kpi-lbl', label));
      mGrid.append(box);
    }
    wrap.append(mGrid);

    const listSec = el('section', 'fh-doc-sec');
    listSec.append(el('h3', '', `回测样本明细 (${this.replayPool.length} 件 · 变化 ${replay.diffs.length} 件)`));
    const tbl = el('div', 'fh-replay-list');
    this.replayPool.forEach((s, idx) => {
      const b = this._evaluate(s, this.committedConfig);
      const a = this._evaluate(s, this.draftConfig);
      const changed = b.outcome !== a.outcome || b.category?.id !== a.category?.id;
      const row = el('button', `fh-replay-row${changed ? ' is-changed' : ''}`);
      row.type = 'button';
      const bLbl = b.classification?.mode === 'classification' ? b.category?.id : b.outcome;
      const aLbl = a.classification?.mode === 'classification' ? a.category?.id : a.outcome;
      row.append(
        el('strong', '', s.name),
        el('span', `fh-pill is-${b.outcome.toLowerCase()}`, `原: ${bLbl}`),
        el('span', '', '→'),
        el('span', `fh-pill is-${a.outcome.toLowerCase()}`, `新: ${aLbl}`),
        el('span', 'fh-muted', a.faultCode || (a.ngReasons?.[0]?.text || '全部合格')),
      );
      row.onclick = () => {
        this.sampleIdx = idx;
        this.activeTab = 'setup';
        this.render();
      };
      tbl.append(row);
    });
    listSec.append(tbl);
    wrap.append(listSec);

    const dataSec = el('section', 'fh-doc-sec');
    dataSec.append(el('h3', '', '跨机台 MES 标准数据协议 & Studio 回流诊断包'));
    const btnBar = el('div', 'fh-doc-actions');
    const exportFieldBtn = el('button', 'fh-touch-btn is-primary', '导出 .agentcv-fieldpack 回流包');
    const exportMesBtn = el('button', 'fh-touch-btn', '导出标准 MES JSON (4 表)');
    exportFieldBtn.type = exportMesBtn.type = 'button';
    exportFieldBtn.onclick = () => this._downloadJson(`${this.bundle.manifest.bundleId}-fieldpack.json`, {
      schema: 'agentcv-fieldpack-1',
      station: this.station,
      lotId: this.currentLotId,
      bundleFingerprint: this.bundle.manifest.bundleFingerprint,
      effectiveConfig: this.committedConfig,
      releaseGatePolicy: this.releaseGatePolicy,
      humanReviews: Object.fromEntries(this.humanReviews),
      events: this.shiftStats.recentEvents,
      measurements: this.shiftStats.recentMeasurements,
    });
    exportMesBtn.onclick = () => this._downloadJson(`${this.station.stationId}-mes-telemetry.json`, {
      schema: 'agentcv-mes-telemetry-1',
      tables: TELEMETRY_TABLES_SCHEMA,
      inspection_events: this.shiftStats.recentEvents,
      measurement_values: this.shiftStats.recentMeasurements,
      audit_and_alarm_events: this.shiftStats.auditLog,
    });
    btnBar.append(exportFieldBtn, exportMesBtn);
    dataSec.append(btnBar);
    wrap.append(dataSec);
  }

  _renderSpcSubView(wrap) {
    const checks = (this.bundle.contracts.output.checks || []).filter(c => c.kind !== 'gate');
    if (!this.spcCheckId || !checks.some(c => c.id === this.spcCheckId)) {
      this.spcCheckId = checks[0]?.id || null;
    }
    const activeCheck = checks.find(c => c.id === this.spcCheckId);
    const activeConfig = this.spcLimitMode === 'baseline' ? this.committedConfig : this.draftConfig;

    const head = el('div', 'fh-doc-head');
    head.append(
      el('h2', '', 'SPC 过程能力分析 & Nelson 漂移预警'),
      el('p', '', '区分短期过程能力 Cpk（移动极差 σ_MR）与长期绩效 Ppk（总体 σ），在产生批量 NG 前提前捕捉均值偏移与单调漂移。'),
    );
    wrap.append(head);

    // Controls: Check Selector + Chart Type + Baseline vs Draft Limits
    const ctrlBar = el('div', 'fh-spc-controls');
    const checkRow = el('div', 'fh-spc-chips');
    for (const c of checks) {
      const b = el('button', 'fh-sim-pill', c.title);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(c.id === this.spcCheckId));
      b.onclick = () => { this.spcCheckId = c.id; this.renderReplay(); };
      checkRow.append(b);
    }

    const modeRow = el('div', 'fh-spc-mode-row');
    for (const [cid, label] of [['control', 'I-MR 控制图'], ['histogram', '分布直方图'], ['boxplot', '分组箱线图']]) {
      const b = el('button', 'fh-sim-pill', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.spcChartType === cid));
      b.onclick = () => { this.spcChartType = cid; this.renderReplay(); };
      modeRow.append(b);
    }
    modeRow.append(el('span', 'fh-sim-sep', '|'));
    for (const [lid, label] of [['draft', '当前草稿公差'], ['baseline', '出厂/现行公差']]) {
      const b = el('button', 'fh-sim-pill', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.spcLimitMode === lid));
      b.onclick = () => { this.spcLimitMode = lid; this.renderReplay(); };
      modeRow.append(b);
    }
    ctrlBar.append(checkRow, modeRow);
    wrap.append(ctrlBar);

    if (!activeCheck) return;

    // Extract real measured series + per-instance grouped series across replayPool
    const series = [];
    const groupMap = new Map();
    let effTol = {specEnabled: activeCheck.specEnabled, lsl: activeCheck.lsl, usl: activeCheck.usl};
    for (const s of this.replayPool) {
      const ev = this._evaluate(s, activeConfig);
      const res = ev.checkResults.find(r => r.checkId === activeCheck.id);
      if (!res) continue;
      effTol = res.tolerance;
      if (isNum(res.worstInstance?.value)) series.push(res.worstInstance.value);
      for (const inst of res.instances) {
        if (!isNum(inst.value) || inst.monitorOnly) continue;
        const key = inst.label || inst.instanceId;
        if (!groupMap.has(key)) groupMap.set(key, []);
        groupMap.get(key).push(inst.value);
      }
    }

    const lsl = effTol.specEnabled ? effTol.lsl : null;
    const usl = effTol.specEnabled ? effTol.usl : null;
    const spc = computeSpcMetrics(series, {lsl, usl, alertPolicy: this.spcAlertPolicy});
    const groups = [...groupMap.entries()].map(([label, values]) => ({label, values}));

    // Chart Container
    const chartCard = el('div', 'fh-spc-chart-card');
    const chartHead = el('div', 'fh-spc-chart-head');
    chartHead.append(
      el('strong', '', `${activeCheck.title} · 规格 ${formatLimitSpec(effTol, activeCheck.unit)}`),
      el('span', `fh-pill is-${spc.grade === 'A+' || spc.grade === 'A' ? 'ok' : spc.grade === 'B' ? 'fault' : spc.grade === 'C' ? 'ng' : 'ok'}`, `能力评级：${spc.grade}`),
    );
    const svgHost = el('div', 'fh-spc-svg-host');
    svgHost.innerHTML = buildSpcChartSvg(this.spcChartType, series, spc, {lsl, usl, unit: activeCheck.unit, groups});
    chartCard.append(chartHead, svgHost);
    wrap.append(chartCard);

    // Scientific SPC Capability KPI Grid
    const u = activeCheck.unit ? ` ${activeCheck.unit}` : '';
    const spcGrid = el('div', 'fh-spc-kpi-grid');
    for (const [label, val, tone] of [
      ['样本均值 / 中位', isNum(spc.mean) ? `${spc.mean} / ${spc.median}${u}` : '—', 'neutral'],
      ['短期 σ(MR) / 总 σ', isNum(spc.stdWithin) ? `${spc.stdWithin} / ${spc.stdOverall}` : '—', 'neutral'],
      ['短期能力 Cpk', isNum(spc.cpk) ? String(spc.cpk) : '—', isNum(spc.cpk) ? (spc.cpk >= 1.33 ? 'ok' : spc.cpk >= 1.0 ? 'warn' : 'ng') : 'neutral'],
      ['长期绩效 Ppk', isNum(spc.ppk) ? String(spc.ppk) : '—', isNum(spc.ppk) ? (spc.ppk >= 1.33 ? 'ok' : spc.ppk >= 1.0 ? 'warn' : 'ng') : 'neutral'],
      ['准确度 Ca / 精密度 Cp', spc.specType === 'two-sided' ? `${spc.ca ?? '—'} / ${spc.cp ?? '—'}` : '单边规格', 'neutral'],
      ['超限率 / 预估 PPM', `${spc.oosPct}% / ${spc.estPpm ?? '—'}`, spc.oosCount ? 'ng' : 'ok'],
    ]) {
      const box = el('div', `fh-kpi-card is-${tone}`);
      box.append(el('span', 'fh-kpi-val fh-kpi-val-sm', val), el('span', 'fh-kpi-lbl', label));
      spcGrid.append(box);
    }
    wrap.append(spcGrid);

    // Dual-Policy Alerts & Nelson Run Rules
    const alertSec = el('section', 'fh-doc-sec');
    alertSec.append(el('h3', '', `SPC 趋势预警与告警策略（触发 ${spc.policyAlerts.length} 项）`));
    if (!spc.policyAlerts.length) {
      alertSec.append(el('div', 'fh-golden-banner is-ok', '✓ 过程受控：未触发 Nelson 趋势漂移或过程能力下限告警'));
    } else {
      for (const a of spc.policyAlerts) {
        alertSec.append(el('div', `fh-golden-banner ${a.severity === 'STOP' ? 'is-ng' : 'is-warn'}`, `[${a.code}] ${a.text}`));
      }
    }
    const spcPolRow = el('div', 'fh-policy-grid');
    for (const [k, lbl, unit, dec] of [
      ['minCpk', 'Cpk 预警下限', '', true],
      ['maxCa', '|Ca| 偏移上限', '', true],
      ['maxOosCount', '窗口超限次数门限', '次', false],
    ]) {
      const c = el('button', 'fh-policy-card');
      c.type = 'button';
      c.append(el('span', 'fh-policy-lbl', lbl), el('strong', 'fh-policy-val', `${this.spcAlertPolicy[k]} ${unit}`));
      c.onclick = () => this.keypad.open({
        mode: 'number',
        allowNegative: false,
        allowDecimal: dec,
        title: lbl,
        value: this.spcAlertPolicy[k],
        min: 0,
        max: 100,
        unit,
        onCommit: v => { this.spcAlertPolicy[k] = v; this.renderReplay(); },
      });
      spcPolRow.append(c);
    }
    alertSec.append(spcPolRow);
    wrap.append(alertSec);
  }

  _renderNgWallSubView(wrap) {
    const ngItems = [];
    this.replayPool.forEach((s, idx) => {
      const ev = this._evaluate(s, this.committedConfig);
      if (ev.outcome !== 'OK') ngItems.push({sample: s, idx, ev});
    });

    const confirmedCount = ngItems.filter(x => this.humanReviews.get(x.sample.id) === 'CONFIRMED_NG').length;
    const falseRejCount = ngItems.filter(x => this.humanReviews.get(x.sample.id) === 'FALSE_REJECT').length;

    const head = el('div', 'fh-doc-head');
    head.append(
      el('h2', '', `NG 缩略图复核墙（共 ${ngItems.length} 件异常 · 已确认真不良 ${confirmedCount} · 标记误剔 ${falseRejCount}）`),
      el('p', '', '质检员可集中复核全部 NG 图像并打标（复判标签同步写入 MES 遥测与 Studio 回流包），点开任意卡片直达叠层详情。'),
    );
    wrap.append(head);

    if (!ngItems.length) {
      wrap.append(el('div', 'fh-golden-banner is-ok', '✓ 当前批次无 NG / FAULT 样本'));
      return;
    }

    const pageSize = 8;
    const totalPages = Math.max(1, Math.ceil(ngItems.length / pageSize));
    this.ngWallPage = Math.max(0, Math.min(totalPages - 1, this.ngWallPage));
    const pageItems = ngItems.slice(this.ngWallPage * pageSize, (this.ngWallPage + 1) * pageSize);

    const grid = el('div', 'fh-ng-wall-grid');
    for (const {sample, idx, ev} of pageItems) {
      const review = this.humanReviews.get(sample.id) || null;
      const defect = this._primaryDefectTag(ev);
      const card = el('article', `fh-ng-wall-card${review === 'FALSE_REJECT' ? ' is-false-rej' : review === 'CONFIRMED_NG' ? ' is-confirmed' : ''}`);

      const thumb = el('div', 'fh-ng-thumb');
      if (sample.imageUrl) {
        const img = el('img', 'fh-ng-thumb-img');
        img.src = sample.imageUrl;
        img.alt = sample.name;
        thumb.append(img);
      } else {
        thumb.append(el('span', 'fh-muted', '无预览图'));
      }
      thumb.append(el('span', `fh-ng-thumb-tag is-${ev.outcome.toLowerCase()}`, defect ? defect.label : ev.outcome));
      thumb.onclick = () => {
        this.sampleIdx = idx;
        this.activeTab = 'setup';
        this.render();
      };

      const info = el('div', 'fh-ng-wall-info');
      info.append(
        el('strong', 'fh-ng-wall-name', sample.name),
        el('span', 'fh-ng-wall-reason', ev.ngReasons?.[0]?.text || ev.faultCode || '—'),
      );

      const revBar = el('div', 'fh-ng-rev-bar');
      const okNgBtn = el('button', `fh-rev-btn${review === 'CONFIRMED_NG' ? ' is-active-ng' : ''}`, '✓ 真不良');
      const fpBtn = el('button', `fh-rev-btn${review === 'FALSE_REJECT' ? ' is-active-fp' : ''}`, '↺ 误剔');
      okNgBtn.type = fpBtn.type = 'button';
      const setReview = label => {
        this.humanReviews.set(sample.id, review === label ? null : label);
        const evt = this.shiftStats.recentEvents.find(e => e.workpiece_sn === sample.workpieceSn);
        if (evt) evt.human_review_label = this.humanReviews.get(sample.id) || null;
        this.renderReplay();
      };
      okNgBtn.onclick = () => setReview('CONFIRMED_NG');
      fpBtn.onclick = () => setReview('FALSE_REJECT');
      revBar.append(okNgBtn, fpBtn);

      card.append(thumb, info, revBar);
      grid.append(card);
    }
    wrap.append(grid);

    if (totalPages > 1) {
      const pager = el('div', 'fh-pager');
      const prev = el('button', 'fh-foot-btn', '‹ 上一页');
      const next = el('button', 'fh-foot-btn', '下一页 ›');
      prev.type = next.type = 'button';
      prev.disabled = this.ngWallPage === 0;
      next.disabled = this.ngWallPage >= totalPages - 1;
      prev.onclick = () => { this.ngWallPage--; this.renderReplay(); };
      next.onclick = () => { this.ngWallPage++; this.renderReplay(); };
      pager.append(prev, el('span', 'fh-sample-info', `第 ${this.ngWallPage + 1} / ${totalPages} 页`), next);
      wrap.append(pager);
    }
  }

  // ── Screen 4: Scientific MSA Qualification, Disk Guard & Living Manual ─────
  renderManual() {
    this.paneManual.replaceChildren();
    const wrap = el('div', 'fh-scroll-doc');

    // 1. Scientific MSA / Gage R&R + Attribute Agreement Qualification
    const msaSec = el('section', 'fh-doc-sec');
    const msaHead = el('div', 'fh-doc-row-head');
    msaHead.append(el('h3', '', '科学验机：MSA 测量系统分析（Gage R&R 重复性 + 分类一致性）'));
    const msaBtns = el('div', 'fh-doc-actions');
    for (const [mid, lbl] of [['static', '静态重复性'], ['dynamic', '动态复测']]) {
      const b = el('button', 'fh-sim-pill', lbl);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.msaMode === mid));
      b.onclick = () => { this.msaMode = mid; this.renderManual(); };
      msaBtns.append(b);
    }
    for (const cyc of [10, 20]) {
      const b = el('button', 'fh-sim-pill', `${cyc} 次巡回`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.msaCycles === cyc));
      b.onclick = () => { this.msaCycles = cyc; this.renderManual(); };
      msaBtns.append(b);
    }
    const runMsaBtn = el('button', 'fh-touch-btn is-primary', '执行 MSA 科学验机');
    runMsaBtn.type = 'button';
    runMsaBtn.onclick = () => {
      this.msaReport = runMsaStudy(this.bundle, this.bundle.goldenSamples || this.replayPool, {
        cycles: this.msaCycles,
        mode: this.msaMode,
        config: this.committedConfig,
      });
      this._logAudit('MSA_QUALIFICATION', `执行 ${this.msaMode === 'dynamic' ? '动态' : '静态'} ${this.msaCycles} 次 MSA 验机：${this.msaReport.overallGrade}`);
      this.renderManual();
    };
    msaBtns.append(runMsaBtn);
    if (this.msaReport) {
      const expBtn = el('button', 'fh-foot-btn', '导出 MSA CSV');
      expBtn.type = 'button';
      expBtn.onclick = () => this._exportMsaCsv();
      msaBtns.append(expBtn);
    }
    msaHead.append(msaBtns);
    msaSec.append(msaHead);

    if (this.msaReport) {
      const gm = AIAG_META[this.msaReport.overallGrade] || AIAG_META.PASS;
      msaSec.append(el('div', `fh-golden-banner is-${gm.tone}`,
        `${this.msaReport.overallGrade === 'PASS' ? '✓' : '⚠'} MSA 综合结论：${gm.label} · ${this.msaReport.mode === 'dynamic' ? '动态复测' : '静态重复性'} × ${this.msaReport.cycles} 次巡回 · 样本数 ${this.msaReport.sampleCount}（bundle ${this.bundle.manifest.bundleFingerprint}）`));

      if (this.msaReport.attributeAgreement) {
        const aa = this.msaReport.attributeAgreement;
        const aaGrid = el('div', 'fh-policy-grid');
        for (const [l, v] of [
          ['属性一致率 (Agreement)', `${aa.agreementPct}% (${aa.agreed}/${aa.total})`],
          ['漏检率 (Escape Rate)', `${aa.escapeRatePct}% (${aa.escapeCount} 件)`],
          ['误剔率 (False Reject)', `${aa.falseRejectRatePct}% (${aa.falseRejectCount} 件)`],
          ['混淆分布', Object.entries(aa.confusion).map(([k, n]) => `${k}:${n}`).join(' · ')],
        ]) {
          const c = el('div', 'fh-policy-card is-static');
          c.append(el('span', 'fh-policy-lbl', l), el('strong', 'fh-policy-val', v));
          aaGrid.append(c);
        }
        msaSec.append(aaGrid);
      }

      // Per-check MSA Table (%P/T, %GRR, NDC, 6σ, Max Range)
      const tbl = el('div', 'fh-msa-table');
      const hdr = el('div', 'fh-msa-row is-head');
      for (const h of ['检测项', '重复性 σ_EV', '6σ 分布', '最大极差 R_max', '%P/T (占公差)', '%GRR / NDC', 'AIAG 分级']) {
        hdr.append(el('span', '', h));
      }
      tbl.append(hdr);
      for (const row of this.msaReport.perCheck) {
        const rm = AIAG_META[row.aiagGrade] || AIAG_META.PASS;
        const tr = el('button', 'fh-msa-row');
        tr.type = 'button';
        tr.append(
          el('strong', '', row.title),
          el('span', '', `${row.sigmaRepeat} ${row.unit}`),
          el('span', '', `${row.spread6s} ${row.unit}`),
          el('span', '', `${row.maxRange} ${row.unit}`),
          el('span', '', row.pctTolerance != null ? `${row.pctTolerance}%` : '—'),
          el('span', '', `${row.pctGrrTv}% / NDC ${row.ndc ?? '—'}`),
          el('span', `fh-pill is-${rm.tone === 'warn' ? 'fault' : rm.tone}`, row.aiagGrade),
        );
        tr.onclick = () => {
          this.msaExpandedCheckId = this.msaExpandedCheckId === row.checkId ? null : row.checkId;
          this.renderManual();
        };
        tbl.append(tr);

        if (this.msaExpandedCheckId === row.checkId && row.partRows?.length) {
          const sub = el('div', 'fh-msa-detail');
          sub.append(el('div', 'fh-muted', `基准：${row.tolBasis} · 展示前 ${Math.min(5, row.partRows.length)} 件样品 × ${row.cycles} 次巡回明细（均值 / 极差）：`));
          for (const pr of row.partRows.slice(0, 5)) {
            sub.append(el('div', 'fh-msa-part-line', `${pr.sampleName}  |  均值 ${pr.mean} ${row.unit}  ·  极差 ${pr.range}  ·  读数 [${pr.readings.slice(0, 5).join(', ')}...]`));
          }
          tbl.append(sub);
        }
      }
      msaSec.append(tbl);
    }
    wrap.append(msaSec);

    // 2. Unattended Storage & Dual Auto-Cleanup Policy (Real OS Disk Probe in Native Mode)
    const storSec = el('section', 'fh-doc-sec');
    const storHead = el('div', 'fh-doc-row-head');
    storHead.append(el('h3', '', '无人值守存图与磁盘防爆双策略'));
    if (this.nativeAvailable) {
      const cleanNowBtn = el('button', 'fh-foot-btn', '立即执行清理');
      cleanNowBtn.type = 'button';
      cleanNowBtn.onclick = async () => {
        try {
          const receipt = await nativeFactoryBridge.executeCleanup();
          await this._syncNativeStatus();
          this._toast(`磁盘清理完成：删除 ${receipt.deletedFiles} 张超期/超水位 OK 图，释放 ${receipt.freedMb} MB`, 'ok');
        } catch (err) {
          this._toast(String(err?.message || err), 'error');
        }
      };
      storHead.append(cleanNowBtn);
    }
    storSec.append(storHead);
    const sp = this.storagePolicy;
    const freeGb = sp.realFreeGb ?? sp.simulatedFreeGb;
    const totalGb = sp.realTotalGb ?? sp.simulatedTotalGb;
    const usedPct = sp.realUsedPct ?? Math.round(((totalGb - freeGb) / Math.max(1, totalGb)) * 100);
    const diskPath = sp.realPath || '未连接原生文件系统（预览态）';
    const diskBar = el('div', 'fh-disk-card');
    diskBar.append(
      el('div', 'fh-disk-head', `存图路径 ${diskPath} · 实测剩余 ${freeGb} GB / ${totalGb} GB（已用 ${usedPct}%）`),
    );
    const syncPolicyNative = async () => {
      if (!this.nativeAvailable) return;
      try {
        const status = await nativeFactoryBridge.updateStoragePolicy({
          enableByDays: sp.enableByDays,
          retainDays: sp.retainDays,
          enableBySpace: sp.enableBySpace,
          triggerFreeGb: sp.triggerFreeGb,
          targetFreeGb: sp.targetFreeGb,
          protectNgAndFault: sp.protectNgAndFault,
        });
        this._applyNativeStatus(status);
      } catch (err) {
        this._toast(String(err?.message || err), 'error');
      }
    };
    const polRow = el('div', 'fh-policy-grid');

    const dayBtn = el('button', `fh-policy-card${sp.enableByDays ? ' is-on' : ''}`);
    dayBtn.type = 'button';
    dayBtn.append(el('span', 'fh-policy-lbl', '策略 1 · 按天数自动删图'), el('strong', 'fh-policy-val', sp.enableByDays ? `保留 ${sp.retainDays} 天` : '已关闭'));
    dayBtn.onclick = () => this.keypad.open({
      mode: 'number', allowNegative: false, allowDecimal: false,
      title: '按天数自动清理原图（保留天数）',
      subtitle: '超过该天数的常规 OK 原图将自动环形清理',
      value: sp.retainDays, min: 1, max: 365, unit: '天',
      presets: [{label: '7 天', value: 7}, {label: '14 天', value: 14}, {label: '30 天', value: 30}],
      onCommit: async v => { sp.enableByDays = true; sp.retainDays = Math.round(v); await syncPolicyNative(); this.renderManual(); },
    });

    const gbBtn = el('button', `fh-policy-card${sp.enableBySpace ? ' is-on' : ''}`);
    gbBtn.type = 'button';
    gbBtn.append(el('span', 'fh-policy-lbl', '策略 2 · 剩余空间警戒清理'), el('strong', 'fh-policy-val', sp.enableBySpace ? `< ${sp.triggerFreeGb} GB 触发` : '已关闭'));
    gbBtn.onclick = () => this.keypad.open({
      mode: 'number', allowNegative: false, allowDecimal: false,
      title: '磁盘剩余空间触发清理阈值',
      subtitle: '剩余空间低于此阈值时自动清理最旧 OK 原图，防止工控机爆盘停线',
      value: sp.triggerFreeGb, min: 10, max: 400, unit: 'GB',
      presets: [{label: '20 GB', value: 20}, {label: '50 GB', value: 50}, {label: '100 GB', value: 100}],
      onCommit: async v => { sp.enableBySpace = true; sp.triggerFreeGb = Math.round(v); await syncPolicyNative(); this.renderManual(); },
    });

    const lockBtn = el('button', `fh-policy-card${sp.protectNgAndFault ? ' is-on' : ''}`);
    lockBtn.type = 'button';
    lockBtn.append(el('span', 'fh-policy-lbl', 'NG / FAULT 样本防误删锁'), el('strong', 'fh-policy-val', sp.protectNgAndFault ? '🔒 已锁定保护' : '⚠ 未保护'));
    lockBtn.onclick = async () => {
      sp.protectNgAndFault = !sp.protectNgAndFault;
      await syncPolicyNative();
      this._logAudit('RETENTION_POLICY_CHANGED', `NG/FAULT 保护锁置为 ${sp.protectNgAndFault ? '开启' : '关闭'}`);
      this.renderManual();
    };

    polRow.append(dayBtn, gbBtn, lockBtn);
    diskBar.append(polRow);
    storSec.append(diskBar);
    wrap.append(storSec);

    // 2B. Pure-Native IO Monitor / Maintenance Jog + WebVisu + Persistent Field-Diff Audit
    if (this.nativeAvailable && this.nativeStatus) {
      const opsSec = el('section', 'fh-doc-sec');
      opsSec.append(el('h3', '', '工业 IO 通道监视 & 局域网 WebVisu 只读伴随服务'));
      const io = this.nativeStatus.io;
      const bitsStr = (io.outputBits || 0).toString(2).padStart(5, '0');
      const opsGrid = el('div', 'fh-policy-grid');
      const ioCard = el('div', 'fh-policy-card is-static');
      ioCard.append(
        el('span', 'fh-policy-lbl', `5 态输出通道 (${io.adapter})`),
        el('strong', 'fh-policy-val', `DO5..DO1 = ${bitsStr} · ${io.lastCategory || 'IDLE'} (#${io.pulseCount})`),
      );
      opsGrid.append(ioCard);

      const jogBtn = el('button', 'fh-policy-card');
      jogBtn.type = 'button';
      jogBtn.append(
        el('span', 'fh-policy-lbl', '维护态 IO 点动自检'),
        el('strong', 'fh-policy-val', this.machineState === 'MAINTENANCE' ? '点动 DO1+DO2 测试脉冲' : '需切换 MAINTENANCE 态'),
      );
      jogBtn.onclick = async () => {
        try {
          const status = await nativeFactoryBridge.manualIoJog(0b00011);
          this._applyNativeStatus(status);
          this.renderManual();
          this._toast('维护态 IO 点动脉冲已发出 (0b00011)', 'ok');
        } catch (err) {
          this._toast(String(err?.message || err), 'error');
        }
      };
      opsGrid.append(jogBtn);

      const wvOn = Boolean(this.nativeStatus.webvisuRunning);
      const wvBtn = el('button', `fh-policy-card${wvOn ? ' is-on' : ''}`);
      wvBtn.type = 'button';
      wvBtn.append(
        el('span', 'fh-policy-lbl', 'WebVisu 局域网只读监控 (CODESYS 思路)'),
        el('strong', 'fh-policy-val', wvOn ? `● 运行中 ${this.nativeStatus.webvisuUrl}` : '点击启动只读 HTTP 监控'),
      );
      wvBtn.onclick = async () => {
        try {
          const status = await nativeFactoryBridge.toggleWebVisu(!wvOn);
          this._applyNativeStatus(status);
          this.renderManual();
          this._toast(status.webvisuRunning ? `WebVisu 已启动：${status.webvisuUrl}` : 'WebVisu 已关闭', 'info');
        } catch (err) {
          this._toast(String(err?.message || err), 'error');
        }
      };
      opsGrid.append(wvBtn);
      opsSec.append(opsGrid);

      const audits = this.nativeStatus.recentAudit || [];
      if (audits.length) {
        const audBox = el('div', 'fh-audit-list');
        audBox.append(el('div', 'fh-muted', `落盘字段级改参审计（${this.nativeStatus.stationRoot}/Audit · 最近 ${Math.min(6, audits.length)} 条）：`));
        for (const rec of audits.slice(0, 6)) {
          const diffStr = (rec.changedFields || []).slice(0, 4).map(f => `${f.name}: ${f.oldValue || '∅'} → ${f.newValue}`).join('；') || '无字段变更';
          audBox.append(el('div', 'fh-msa-part-line', `[${rec.timestamp.slice(0, 19).replace('T', ' ')}] ${rec.actorDisplayName} · ${rec.action} · ${diffStr}`));
        }
        opsSec.append(audBox);
      }
      wrap.append(opsSec);
    }

    // 3. Standardized Q/V/H/S Alarm Troubleshooting Catalog
    const almSec = el('section', 'fh-doc-sec');
    almSec.append(el('h3', '', `告警与故障码排障活手册 (${this.bundle.contracts.alarmCatalog.length} 条)`));
    const almGrid = el('div', 'fh-alarm-grid');
    for (const alm of this.bundle.contracts.alarmCatalog) {
      const card = el('article', `fh-alarm-card is-${(alm.severity || 'WARN').toLowerCase()}${this.focusedAlarmCode === alm.code ? ' is-focused' : ''}`);
      card.append(
        el('div', 'fh-alarm-head', `[${alm.code}] ${alm.title} · PLC:${alm.plcBit}${alm.stopLine ? ' · 停线' : ''}`),
        el('p', 'fh-alarm-desc', alm.description),
        el('div', 'fh-alarm-sub', `可能原因：${(alm.probableCauses || []).join('；')}`),
        el('div', 'fh-alarm-steps', `排查步骤：${(alm.operatorSteps || []).map((s, i) => `${i + 1}) ${s}`).join('  ')}`),
      );
      almGrid.append(card);
    }
    almSec.append(almGrid);
    wrap.append(almSec);

    // 4. Embedded Ontology Living Manual
    const ontSec = el('section', 'fh-doc-sec');
    ontSec.append(
      el('h3', '', '随包本体规格说明（离线可读）'),
      el('p', 'fh-goal-prose', this.bundle.docs?.goal || '—'),
    );
    const conds = this.bundle.docs?.ontologySummary?.conditions || [];
    if (conds.length) ontSec.append(el('div', 'fh-alarm-sub', `适用条件：${conds.map(c => c.name).join(' · ')}`));
    const nuis = this.bundle.docs?.ontologySummary?.nuisanceFactors || [];
    if (nuis.length) ontSec.append(el('div', 'fh-alarm-sub', `已知非缺陷干扰因子：${nuis.map(n => n.name).join(' · ')}`));
    wrap.append(ontSec);

    this.paneManual.append(wrap);
  }

  _exportMsaCsv() {
    if (!this.msaReport) return;
    const lines = ['check_id,title,unit,sigma_repeat,spread_6s,max_range,pct_tolerance,pct_grr_tv,ndc,aiag_grade'];
    for (const r of this.msaReport.perCheck) {
      lines.push([r.checkId, `"${r.title}"`, r.unit, r.sigmaRepeat, r.spread6s, r.maxRange, r.pctTolerance ?? '', r.pctGrrTv, r.ndc ?? '', r.aiagGrade].join(','));
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], {type: 'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.bundle.manifest.bundleId}-msa-${this.msaReport.mode}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    this._toast('已导出 MSA 验机 CSV 报告', 'ok');
  }

  _downloadJson(filename, data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    this._toast(`已导出 ${filename}`, 'ok');
  }

  destroy() {
    clearInterval(this.autoTimer);
    this._cancelPendingPreview();
    this.canvasMonitor.destroy();
    this.canvasSetup.destroy();
  }
}
