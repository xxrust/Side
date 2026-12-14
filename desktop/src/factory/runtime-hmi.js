import {STATE_META, WORKPIECE_OUTCOME_META, CONDITION_REASON_LABELS, TELEMETRY_TABLES_SCHEMA, lintFactoryBundle, sanitizeFieldDescription} from './bundle-contract.js';
import {evaluateSample, formatLimitSpec, runWhatIfReplay, buildTelemetryRows, computeParamOverridesKey} from './evaluation-engine.js';
import {computeSpcMetrics, runMsaStudy, evaluateReleaseGate, buildSpcChartSvg} from './quality-engine.js';
import {TouchKeypadSheet} from './touch-keypad.js';
import {WysiwygCanvas} from './wysiwyg-canvas.js';
import {nativeFactoryBridge} from './native-bridge.js';
import {resultGeometryPoints} from '../result-geometry.js';
import {checkMeasurementEvidence, measurementDefinitionValid, measurementOverlays} from '../measurement-evidence.js';
import {buildParameterGuide} from './parameter-guide.js';
import {
  MachineController,
  normalizeMachineSpec,
  parsePlcPointTableCsv,
  createDemoIntegratedStationSpec,
} from './machine-spec.js';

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
  quality: '质量工程师',
  maintenance: '设备维护',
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
  constructor(mountEl, {
    bundle,
    station = {},
    initialTab = 'monitor',
    previewMode = false,
    schemeCompilation = null,
    onBackToStudio = null,
    onQuickCompile = null,
    onSendCompileFixToAgent = null,
    onPreviewParams = null,
  } = {}) {
    this.mountEl = mountEl;
    this.bundle = bundle;
    this.previewMode = Boolean(previewMode);
    this.schemeCompilation = schemeCompilation;
    this.station = {
      plantId: station.plantId || 'PLANT-01',
      lineId: station.lineId || 'LINE-A',
      stationId: station.stationId || 'VISION-01',
    };
    this.onBackToStudio = onBackToStudio;
    this.onQuickCompile = onQuickCompile;
    this.onSendCompileFixToAgent = onSendCompileFixToAgent;
    this.onPreviewParams = onPreviewParams;
    this._lastNativeStatusSig = null;
    this.activeTunableParam = null;
    this.thresholdMaskEnabled = true;
    this.showOperatorRaster = false;
    this.paramPreviewState = null;
    this._previewAbort = null;
    this._previewTimer = null;
    this._previewSeq = 0;

    this.activeTab = initialTab;
    this.replaySubTab = 'gate'; // 'gate' | 'spc' | 'ngwall'
    this.manualSubTab = 'verify'; // 'verify' | 'ops' | 'hardware' | 'alarms'
    this.hardwareSubTab = 'cylinders'; // 'cylinders' | 'axes' | 'vision'
    this.hardwareCylPage = 0;
    this.hardwareAxisId = null;
    this.hardwareSimOpen = false;
    this.settingsSubTab = null; // null (auto) | 'access' | 'approvals' | 'recipes'
    this.setupListPage = 0;
    this.replayListPage = 0;
    this.replayGateFilter = 'all'; // 'all' | 'changed' | 'ng'
    this.replayViewMode = 'list'; // 'list' | 'grid' | 'single'
    this.replayGridPageSize = 6; // default 6 per page in 大图 mode, user-configurable
    this.replayMatrixCell = null; // {fromId, toId, fromLabel, toLabel} | null
    this.ngWallFilter = 'all'; // 'all' | 'unreviewed' | 'confirmed' | 'false_rej'
    this.msaPage = 0;
    this.alarmPage = 0;
    this.alarmFilter = 'all'; // 'all' | 'stop' | 'warn'
    this.selectedAlarmCode = null;
    this.approvalPage = 0;
    this.recipePage = 0;
    this.auditPage = 0;
    this.showAuditLog = false;
    this.spcChartType = 'control'; // 'control' | 'histogram' | 'boxplot'
    this.spcLimitMode = 'draft'; // 'draft' | 'baseline'
    this.spcCheckPage = 0;
    this.spcAlertIdx = 0;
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
    this.setupFlowOpen = false; // Decision flow strip hidden by default in Setup so canvas stays uncluttered
    this.parameterGuideOpen = new Map();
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

    this.machine = new MachineController(bundle?.contracts?.machineSpec || null, {
      onChange: () => {
        if (this.activeTab === 'manual' && this.manualSubTab === 'hardware') {
          this.renderManual();
          this._syncTopbarCompileBadge();
    this._syncTopbarHardwareLeds();
        } else {
          this.render();
        }
      },
    });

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
      this.authTimer = setInterval(() => { void this._syncNativeStatus({fromPoll: true}); }, 5000);
    }
  }

  _nativeStatusSignature(status) {
    if (!status) return '';
    const recipeId = this.bundle?.manifest?.bundleId || '';
    const recipe = status.recipes?.recipes?.[recipeId];
    const changes = (status.recipes?.changes || [])
      .filter(c => c.recipeId === recipeId)
      .map(c => `${c.id}:${c.status}:${c.decidedAt || ''}`);
    return JSON.stringify({
      machineState: status.machineState,
      username: status.auth?.username,
      roles: status.auth?.roles,
      permissions: status.auth?.permissions,
      needsBootstrap: Boolean(status.access?.needsBootstrap),
      lotId: status.station?.lotId,
      saveMode: status.station?.imageSaveMode,
      webvisu: Boolean(status.webvisuRunning),
      alarmCodes: (status.activeAlarms || []).map(a => a.code),
      recipeRev: recipe?.revision || 0,
      recipeFp: recipe?.fingerprint || '',
      registryKeys: Object.keys(status.recipes?.registry || {}).sort(),
      changes,
    });
  }

  _isEditingFormInput() {
    const active = document?.activeElement;
    if (!active || !this.shell?.contains?.(active)) return false;
    const tag = String(active.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  _applyNativeStatus(status) {
    if (!status) return;
    this.nativeStatus = status;
    this.machineState = status.machineState || this.machineState;
    if (status.auth) this.authSession = status.auth;
    const recipe = status.recipes?.recipes?.[this.bundle.manifest.bundleId];
    const revision = recipe?.revision || 0;
    if (this._recipeIdentity !== this.bundle.manifest.bundleId || this._recipeRevision !== revision) {
      this._recipeIdentity = this.bundle.manifest.bundleId;
      this._recipeRevision = revision;
      this.committedConfig = structuredClone(recipe?.snapshot || {tolerances: {}, paramOverrides: {}});
      this.draftConfig = structuredClone(this.committedConfig);
      this.paramPreviewState = null;
    }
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

  async _syncNativeStatus({fromPoll = false} = {}) {
    try {
      const status = await nativeFactoryBridge.getStatus();
      const nextSig = this._nativeStatusSignature(status);
      const prevAuth = this.authSession?.username;
      const prevPerms = JSON.stringify(this.authSession?.permissions || []);
      const changed = nextSig !== this._lastNativeStatusSig;
      this._lastNativeStatusSig = nextSig;
      this._applyNativeStatus(status);
      if (fromPoll) {
        if (!changed) return;
        const authChanged = prevAuth !== this.authSession?.username
          || prevPerms !== JSON.stringify(this.authSession?.permissions || []);
        // Never wipe active textareas/sliders during background polls unless auth actually changed
        if (!authChanged && this._isEditingFormInput()) return;
      }
      this.render();
    } catch (err) {
      if (!fromPoll) this._toast(`连接原生终端内核失败：${err?.message || err}`, 'error');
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
        recipeId: this.bundle.manifest.bundleId,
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
        recipeId: this.bundle.manifest.bundleId,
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

  _openNgParetoModal(ngRows, denom, curDefect) {
    const dlg = el('div', 'fh-modal-backdrop fh-pareto-modal-backdrop');
    const card = el('div', 'fh-modal-card fh-pareto-modal');
    const PARETO_COLORS = ['#ef4444', '#f59e0b', '#38bdf8', '#a78bfa', '#34d399'];
    const OTHER_COLOR = '#64748b';
    const pageSize = 6;
    let page = 0;

    // Precompute cumulative percentages for true Pareto analysis
    let running = 0;
    const enriched = ngRows.map((item, idx) => {
      running += item.count;
      return {
        ...item,
        rank: idx + 1,
        pct: (item.count / denom) * 100,
        cumPct: (running / denom) * 100,
        color: idx < PARETO_COLORS.length ? PARETO_COLORS[idx] : OTHER_COLOR,
      };
    });

    const renderPage = () => {
      card.replaceChildren();
      const head = el('div', 'fh-pareto-modal-head');
      const titleBox = el('div', 'fh-panel-title-wrap');
      titleBox.append(
        el('h3', '', `全部 NG 分类帕累托分布（共 ${enriched.length} 类 · ${denom} 件）`),
        el('span', 'fh-muted', '按件数降序排列，含累计占比；点击任意瑕疵类直接查看对应样本'),
      );
      const closeX = el('button', 'fh-foot-btn', '关闭');
      closeX.type = 'button';
      closeX.onclick = () => dlg.remove();
      head.append(titleBox, closeX);
      card.append(head);

      // Full-width 100% stacked bar (Top-5 + rest)
      const stack = el('div', 'fh-pareto-stack is-lg');
      const top5 = enriched.slice(0, 5);
      const tail = enriched.slice(5);
      for (const item of top5) {
        const seg = el('span', 'fh-pareto-seg');
        seg.style.width = `${Math.max(1.2, item.pct)}%`;
        seg.style.backgroundColor = item.color;
        seg.title = `#${item.rank} ${item.label}：${item.count} 件 (${item.pct.toFixed(1)}%)`;
        stack.append(seg);
      }
      if (tail.length) {
        const tailPct = tail.reduce((s, r) => s + r.pct, 0);
        const seg = el('span', 'fh-pareto-seg is-other');
        seg.style.width = `${Math.max(1.2, tailPct)}%`;
        seg.style.backgroundColor = OTHER_COLOR;
        seg.title = `其余 ${tail.length} 类：${tailPct.toFixed(1)}%`;
        stack.append(seg);
      }
      card.append(stack);

      const totalPages = Math.max(1, Math.ceil(enriched.length / pageSize));
      if (page >= totalPages) page = totalPages - 1;
      const slice = enriched.slice(page * pageSize, (page + 1) * pageSize);

      const table = el('div', 'fh-pareto-modal-list');
      for (const item of slice) {
        const isCurrent = curDefect?.id === item.id;
        const row = el('button', `fh-pareto-modal-row${isCurrent ? ' is-current' : ''}`);
        row.type = 'button';
        const rankEl = el('span', 'fh-pareto-rank', `#${item.rank}`);
        const nameCol = el('div', 'fh-pareto-modal-name');
        const swatch = el('span', 'fh-pareto-swatch');
        swatch.style.backgroundColor = item.color;
        nameCol.append(
          swatch,
          el('span', 'fh-pareto-name', item.label),
          ...(isCurrent ? [el('span', 'fh-pareto-cur-tag', '当前')] : []),
        );
        const barCol = el('div', 'fh-pareto-track is-modal');
        const fill = el('div', 'fh-pareto-fill');
        fill.style.width = `${Math.max(3, item.pct)}%`;
        fill.style.backgroundColor = item.color;
        barCol.append(fill);
        const statCol = el('span', 'fh-pareto-modal-stat', `${item.count} 件 · ${item.pct.toFixed(1)}%`);
        const cumCol = el('span', 'fh-pareto-modal-cum', `累计 ${item.cumPct.toFixed(0)}%`);
        row.append(rankEl, nameCol, barCol, statCol, cumCol);
        row.onclick = () => {
          dlg.remove();
          this.sampleIdx = item.sampleIdx;
          this.activeTab = 'setup';
          this.render();
        };
        table.append(row);
      }
      card.append(table);

      const foot = el('div', 'fh-pareto-modal-foot');
      if (totalPages > 1) {
        foot.append(this._buildTouchPager(page, totalPages, p => { page = p; renderPage(); }, {label: '页', totalItems: enriched.length}));
      }
      const wallJump = el('button', 'fh-foot-btn is-primary', '前往 NG 图墙 →');
      wallJump.type = 'button';
      wallJump.onclick = () => {
        dlg.remove();
        this.activeTab = 'replay';
        this.replaySubTab = 'ngwall';
        this.render();
      };
      foot.append(wallJump);
      card.append(foot);
    };

    renderPage();
    dlg.append(card);
    this.shell.append(dlg);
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
      ['MAINTENANCE', '维护态（需设备维护职别，允许 IO 点动）'],
    ]) {
      const b = el('button', `fh-touch-btn${this.machineState === st ? ' is-primary' : ''}`);
      b.type = 'button';
      if (this.nativeAvailable) b.disabled = !this._can(st === 'MAINTENANCE' || ['FAULT', 'MAINTENANCE'].includes(this.machineState) ? 'maintenance.perform' : st === 'OFFLINE_TEST' ? 'recipe.edit' : 'production.operate');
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

  _can(permission) {
    // Browser preview and Studio /factory sandbox allow local draft tuning & visual preview,
    // while never faking real station authentication, submission, approval, or production IO.
    if ((!this.nativeAvailable || this.previewMode) && permission === 'recipe.edit') return true;
    return this.nativeAvailable && Boolean(this.authSession?.permissions?.includes(permission));
  }

  _renderApprovalValidationSummary(container, validation, replaySummary) {
    const val = validation && typeof validation === 'object' ? validation : null;
    const summaryBox = el('div', 'fh-approval-grid');
    const addKv = (label, value, cls = '') => {
      const cell = el('div', `fh-approval-kv${cls ? ` ${cls}` : ''}`);
      cell.append(el('span', 'fh-approval-k', label), el('strong', 'fh-approval-v', String(value)));
      summaryBox.append(cell);
    };

    if (val) {
      const passed = val.passed === true;
      const capSupported = val.productionCapability?.supported;
      addKv('后端验收结论', passed ? '通过 (可正式放行)' : '未通过 (需驳回或例外)', passed ? 'is-ok' : 'is-ng');
      if (Number.isFinite(val.sampleCount)) addKv('固定验证样本', `${val.sampleCount} 帧`);
      if (capSupported === false) {
        addKv('生产执行能力', val.productionCapability?.reason || '当前不支持原生生产执行', 'is-ng');
      } else if (capSupported === true) {
        addKv('生产执行能力', '已验证原生生产能力', 'is-ok');
      }
      const m = val.matrix || {};
      if (Object.keys(m).length) {
        addKv('OK→OK / NG→NG', `${m.okToOk ?? 0} / ${m.ngToNg ?? 0}`);
        addKv('漏检风险 (NG→OK)', `${m.ngToOk ?? 0} 件`, (m.ngToOk ?? 0) > 0 ? 'is-ng' : 'is-ok');
        addKv('新增误剔 (OK→NG)', `${m.okToNg ?? 0} 件`, (m.okToNg ?? 0) > 0 ? 'is-warn' : '');
        if ((m.categoryChanged ?? 0) > 0 || (m.toFault ?? 0) > 0) {
          addKv('分类变动 / FAULT', `${m.categoryChanged ?? 0} / ${m.toFault ?? 0}`, 'is-ng');
        }
      }
      container.append(summaryBox);
      if (val.summary) container.append(el('p', 'fh-muted', val.summary));
      if (Array.isArray(val.hardErrors) && val.hardErrors.length) {
        const errBox = el('div', 'fh-approval-errors');
        errBox.append(el('strong', '', `硬性拦截项 (${val.hardErrors.length})：`));
        for (const err of val.hardErrors) {
          errBox.append(el('div', '', `• ${typeof err === 'string' ? err : (err.message || err.code || JSON.stringify(err))}`));
        }
        container.append(errBox);
      }
    }

    const rep = replaySummary && typeof replaySummary === 'object' ? replaySummary : null;
    if (rep && (rep.summary || rep.matrix || Number.isFinite(rep.total))) {
      const rm = rep.matrix || {};
      const parts = [];
      if (Number.isFinite(rep.total)) parts.push(`样本 ${rep.total} 帧`);
      if (Object.keys(rm).length) {
        parts.push(`OK→OK ${rm.okToOk ?? 0}`);
        parts.push(`NG→OK ${rm.ngToOk ?? 0}`);
        parts.push(`OK→NG ${rm.okToNg ?? 0}`);
      }
      if (rep.summary) parts.push(rep.summary);
      container.append(el('p', 'fh-muted', `客户端回测参考：${parts.join(' · ')}`));
    }

    if (val || rep) {
      const raw = el('details', 'fh-approval-json');
      raw.append(el('summary', '', '查看原始校验明细 (JSON)'));
      if (val) raw.append(el('pre', 'fh-muted', JSON.stringify(val, null, 2)));
      if (rep) raw.append(el('pre', 'fh-muted', JSON.stringify(rep, null, 2)));
      container.append(raw);
    }
  }

  _buildTouchPager(page, totalPages, onChange, {label = '页', totalItems = null} = {}) {
    const pager = el('div', 'fh-pager');
    const prev = el('button', 'fh-foot-btn fh-page-btn', '‹ 上一页');
    const next = el('button', 'fh-foot-btn fh-page-btn', '下一页 ›');
    prev.type = next.type = 'button';
    prev.disabled = page <= 0;
    next.disabled = page >= totalPages - 1;
    prev.onclick = () => onChange(Math.max(0, page - 1));
    next.onclick = () => onChange(Math.min(totalPages - 1, page + 1));
    const countText = totalItems != null ? `第 ${page + 1} / ${totalPages} ${label}（共 ${totalItems} 条）` : `第 ${page + 1} / ${totalPages} ${label}`;
    pager.append(prev, el('span', 'fh-page-info', countText), next);
    return pager;
  }

  renderPeopleSettings() {
    const wrap = el('div', 'fh-paged-doc fh-ops-layout');
    const metadata = this.nativeStatus?.access;
    const allChanges = this.nativeStatus?.recipes?.changes?.filter(c => c.recipeId === this.bundle.manifest.bundleId).slice().reverse() || [];
    const pendingCount = allChanges.filter(c => c.status === 'pending').length;
    const registeredList = Object.values(this.nativeStatus?.recipes?.registry || {});
    const activeSub = this.settingsSubTab || (this._can('recipe.review') && pendingCount > 0 ? 'approvals' : 'access');

    if (this.nativeAvailable && metadata?.needsBootstrap) {
      const boot = el('section', 'fh-card-panel fh-bootstrap-banner');
      const bootHead = el('div', 'fh-panel-head');
      const bootTitle = el('div', 'fh-panel-title-wrap');
      bootTitle.append(
        el('h3', '', '首次启用：初始化本机设备管理员'),
        el('span', 'fh-panel-sub', '当前工位未建立个人账号，需先创建首位管理员'),
      );
      const bootBtn = el('button', 'fh-touch-btn is-primary', '首次初始化设备管理员');
      bootBtn.type = 'button';
      bootBtn.onclick = () => this._openBootstrapAdminModal();
      bootHead.append(bootTitle, bootBtn);
      boot.append(bootHead);
      wrap.append(boot);
    }

    const subNav = el('div', 'fh-sub-tabs');
    for (const [id, label] of [
      ['access', '人员与权限'],
      ['approvals', pendingCount ? `配方审批 (${pendingCount} 待审)` : `配方审批 (${allChanges.length})`],
      ['recipes', `本机配方库 (${registeredList.length})`],
    ]) {
      const b = el('button', 'fh-sub-tab', label);
      b.type = 'button';
      b.dataset.subtab = id;
      b.setAttribute('aria-selected', String(activeSub === id));
      b.onclick = () => { this.settingsSubTab = id; this.renderPeopleSettings(); };
      subNav.append(b);
    }
    wrap.append(subNav);

    if (activeSub === 'access') {
      const split = el('div', 'fh-settings-grid');

      // Left column: Current session + My Permissions
      const idCard = el('section', 'fh-card-panel');
      const idHead = el('div', 'fh-panel-head');
      const userMeta = el('div', 'fh-panel-title-wrap');
      const rolesText = (this.authSession.roles || [this.authSession.role]).filter(Boolean).map(r => ROLE_LABELS[r] || r).join(' / ');
      userMeta.append(
        el('h3', '', `${this.authSession.displayName || '操作员'} (${this.authSession.username || 'operator'})`),
        el('span', 'fh-panel-sub', `当前职别：${rolesText || '操作员'}`),
      );
      const idActions = el('div', 'fh-doc-actions');
      const switchBtn = el('button', 'fh-foot-btn', '切换账号');
      switchBtn.type = 'button';
      switchBtn.onclick = () => this._openAuthModal();
      idActions.append(switchBtn);
      if (this._can('accounts.manage')) {
        const manage = el('button', 'fh-foot-btn is-primary', '人员管理');
        manage.type = 'button';
        manage.onclick = () => this._openPeopleManager();
        idActions.append(manage);
      }
      idHead.append(userMeta, idActions);
      idCard.append(idHead);

      if (!metadata) {
        idCard.append(el('div', 'fh-status-line', '未连接原生账号服务（预览模式），职别与权限在工位端生效。'));
      } else {
        const permTable = el('div', 'fh-ind-table');
        const pHead = el('div', 'fh-ind-row is-head');
        pHead.append(el('span', '', '权限项'), el('span', 'fh-ind-col-st', '状态'));
        permTable.append(pHead);
        for (const p of metadata.permissions || []) {
          const granted = this._can(p.id);
          const row = el('div', `fh-ind-row${granted ? ' is-granted' : ''}`);
          row.append(
            el('span', '', p.label),
            el('span', `fh-ind-state ${granted ? 'is-on' : 'is-off'}`, granted ? '已授权' : '未授权'),
          );
          permTable.append(row);
        }
        idCard.append(permTable);
      }
      split.append(idCard);

      // Right column: Role Capability Table (crisp industrial 2-col table)
      if (metadata?.roles?.length) {
        const roleSec = el('section', 'fh-card-panel');
        roleSec.append(el('div', 'fh-panel-head', ''), );
        roleSec.lastChild.append(el('h3', '', '工位职别分工'));
        const roleTable = el('div', 'fh-ind-table');
        const rHead = el('div', 'fh-ind-row is-head is-role-row');
        rHead.append(el('span', '', '职别'), el('span', '', '职责范围'));
        roleTable.append(rHead);
        for (const r of metadata.roles) {
          const labels = (r.permissions || []).map(id => metadata.permissions?.find(p => p.id === id)?.label || id);
          const row = el('div', 'fh-ind-row is-role-row');
          row.append(el('strong', '', r.label), el('span', '', labels.join('；')));
          roleTable.append(row);
        }
        roleSec.append(roleTable);
        split.append(roleSec);
      }
      wrap.append(split);
    } else if (activeSub === 'approvals') {
      const appSec = el('section', 'fh-card-panel fh-paged-panel');
      const appHead = el('div', 'fh-panel-head');
      appHead.append(
        el('h3', '', `配方审批 · ${this.bundle.manifest.name}`),
        el('span', 'fh-panel-sub', pendingCount ? `待审 ${pendingCount} 项` : `共 ${allChanges.length} 条记录`),
      );
      appSec.append(appHead);

      const statusLabels = {pending: '待审', approved: '已放行', exception: '例外放行', rejected: '已驳回'};
      if (!allChanges.length) {
        appSec.append(el('div', 'fh-status-line', '暂无配方审批记录'));
      } else {
        const totalPages = allChanges.length;
        if (this.approvalPage >= totalPages) this.approvalPage = totalPages - 1;
        const c = allChanges[this.approvalPage];
        const card = el('article', 'fh-approval-card');
        const head = el('div', 'fh-approval-head');
        head.append(
          el('strong', '', `${c.id}  |  提交人：${c.submitter}  |  基线 v${c.baselineRevision}`),
          el('span', `fh-approval-pill is-${c.status || 'pending'}`, statusLabels[c.status] || c.status),
        );
        card.append(head);
        if (c.changedFields?.length) {
          const diffTable = el('div', 'fh-ind-table');
          for (const f of c.changedFields) {
            const row = el('div', 'fh-ind-row is-diff-row');
            row.append(el('span', '', f.name), el('strong', '', `${f.oldValue} → ${f.newValue}`));
            diffTable.append(row);
          }
          card.append(diffTable);
        }
        this._renderApprovalValidationSummary(card, c.validation, c.replaySummary);
        if (c.reviewer) {
          card.append(el('div', 'fh-panel-sub', `审核：${c.reviewer} · ${c.decidedAt || ''}${c.reason ? ` · ${c.reason}` : ''}`));
        }
        if (c.status === 'pending' && this._can('recipe.review')) {
          const reason = el('textarea', 'fh-auth-input');
          reason.placeholder = '普通批准可不填；例外放行或驳回必须填写原因';
          card.append(reason);
          const btnRow = el('div', 'fh-modal-actions');
          for (const [decision, label] of [['approve', '正式放行'], ['exception', '例外放行'], ['reject', '驳回']]) {
            const button = el('button', `fh-foot-btn${decision === 'approve' ? ' is-primary' : ''}`, label);
            button.type = 'button';
            button.disabled = c.submitter === this.authSession.username || (decision !== 'reject' && (c.validation?.productionCapability?.supported === false || c.validation?.hardErrors?.length > 0 || this.machineState === 'AUTO_RUN')) || (decision === 'approve' && !c.validation?.passed);
            button.onclick = async () => {
              button.disabled = true;
              try {
                await nativeFactoryBridge.reviewChange(c.id, decision, reason.value);
                await this._syncNativeStatus();
                this.render();
              } catch (err) { this._toast(String(err?.message || err), 'error'); button.disabled = false; }
            };
            btnRow.append(button);
          }
          card.append(btnRow);
          if (c.submitter === this.authSession.username) {
            card.append(el('div', 'fh-panel-sub', '同一账号不能审核本人提交，请切换质量账号'));
          }
        }
        appSec.append(card);
        if (totalPages > 1) {
          appSec.append(this._buildTouchPager(this.approvalPage, totalPages, p => { this.approvalPage = p; this.renderPeopleSettings(); }, {label: '条', totalItems: totalPages}));
        }
      }
      wrap.append(appSec);
    } else {
      const recSec = el('section', 'fh-card-panel fh-paged-panel');
      const recHead = el('div', 'fh-panel-head');
      recHead.append(
        el('h3', '', `本机配方库 · 当前：${this.bundle.manifest.name} v${this.bundle.manifest.version}`),
      );
      const recActs = el('div', 'fh-doc-actions');
      const importRecipeBtn = el('button', 'fh-foot-btn fh-import-recipe-btn', '导入配方');
      importRecipeBtn.type = 'button';
      importRecipeBtn.onclick = () => this.importInput?.click();
      recActs.append(importRecipeBtn);
      if (this._can('station.manage')) {
        const register = el('button', 'fh-foot-btn', '登记本机配方');
        register.type = 'button';
        register.onclick = async () => {
          try { const registered = await nativeFactoryBridge.registerRecipeFile(); await this._syncNativeStatus(); this.loadBundle(registered.bundle); }
          catch (err) { this._toast(String(err?.message || err), 'error'); }
        };
        recActs.append(register);
        const nativeRegister = el('button', 'fh-foot-btn', '登记 Lid-Pkg 原生配方');
        nativeRegister.type = 'button';
        nativeRegister.onclick = async () => {
          try { const registered = await nativeFactoryBridge.registerRecipeFile(true); await this._syncNativeStatus(); this.loadBundle(registered.bundle); }
          catch (err) { this._toast(String(err?.message || err), 'error'); }
        };
        recActs.append(nativeRegister);
      }
      recHead.append(recActs);
      recSec.append(recHead);

      if (!registeredList.length) {
        recSec.append(el('div', 'fh-status-line', '暂无已登记配方'));
      } else {
        const pageSize = 6;
        const totalPages = Math.max(1, Math.ceil(registeredList.length / pageSize));
        if (this.recipePage >= totalPages) this.recipePage = totalPages - 1;
        const slice = registeredList.slice(this.recipePage * pageSize, (this.recipePage + 1) * pageSize);
        const recGrid = el('div', 'fh-recipe-grid');
        for (const registered of slice) {
          const m = registered.bundle.manifest;
          const isCurrent = m.bundleId === this.bundle.manifest.bundleId;
          const card = el('div', `fh-recipe-card${isCurrent ? ' is-active' : ''}`);
          const info = el('div', 'fh-panel-title-wrap');
          info.append(
            el('strong', '', m.name || m.bundleId),
            el('span', 'fh-panel-sub', `v${m.version || '1.0'}${registered.nativeVerified ? ' · 原生已验' : ''}`),
          );
          const load = el('button', `fh-foot-btn${isCurrent ? '' : ' is-primary'}`, isCurrent ? '当前使用' : '载入');
          load.type = 'button';
          load.disabled = isCurrent;
          load.onclick = () => this.loadBundle(structuredClone(registered.bundle));
          card.append(info, load);
          recGrid.append(card);
        }
        recSec.append(recGrid);
        if (totalPages > 1) {
          recSec.append(this._buildTouchPager(this.recipePage, totalPages, p => { this.recipePage = p; this.renderPeopleSettings(); }, {totalItems: registeredList.length}));
        }
      }
      wrap.append(recSec);
    }

    this.paneSettings.replaceChildren(wrap);
  }

  _openBootstrapAdminModal() {
    const dlg = el('div', 'fh-modal-backdrop');
    const card = el('div', 'fh-modal-card');
    card.append(
      el('h3', '', '首次初始化设备管理员'),
      el('p', 'fh-muted', '仅在全新空白工位允许执行一次：创建首位「设备管理员」个人账号并自动登录。口令至少 8 位。'),
    );
    const form = el('div', 'fh-auth-form');
    const username = el('input', 'fh-auth-input');
    username.placeholder = '管理员用户名（字母/数字/_-.，例如 admin_zhang）';
    username.autocomplete = 'username';
    const displayName = el('input', 'fh-auth-input');
    displayName.placeholder = '管理员姓名（例如 张工）';
    const password = el('input', 'fh-auth-input');
    password.type = 'password';
    password.autocomplete = 'new-password';
    password.placeholder = '设置初始口令（至少 8 位）';
    const confirm = el('input', 'fh-auth-input');
    confirm.type = 'password';
    confirm.autocomplete = 'new-password';
    confirm.placeholder = '再次确认口令';
    form.append(username, displayName, password, confirm);

    const row = el('div', 'fh-modal-actions');
    const submit = el('button', 'fh-touch-btn is-primary', '创建管理员并登录');
    submit.type = 'button';
    submit.onclick = async () => {
      try {
        if (!username.value.trim() || !displayName.value.trim()) {
          throw new Error('请填写管理员用户名与姓名');
        }
        if (password.value.length < 8) {
          throw new Error('初始口令至少需要 8 位字符');
        }
        if (password.value !== confirm.value) {
          throw new Error('两次输入的口令不一致');
        }
        const status = await nativeFactoryBridge.initializeAdmin(username.value.trim(), displayName.value.trim(), password.value);
        password.value = '';
        confirm.value = '';
        this._applyNativeStatus(status);
        dlg.remove();
        this.render();
        this._toast(`设备管理员已初始化并登录：${this.authSession.displayName}`, 'ok');
      } catch (err) {
        password.value = '';
        confirm.value = '';
        this._toast(`初始化失败：${err?.message || err}`, 'error');
      }
    };
    const cancel = el('button', 'fh-foot-btn', '取消');
    cancel.type = 'button';
    cancel.onclick = () => { password.value = ''; confirm.value = ''; dlg.remove(); };
    row.append(submit, cancel);
    card.append(form, row);
    dlg.append(card);
    this.shell.append(dlg);
    username.focus();
  }

  async _openPeopleManager() {
    try {
      const people = await nativeFactoryBridge.people();
      const dlg = el('div', 'fh-modal-backdrop');
      const card = el('div', 'fh-modal-card');
      card.append(el('h3', '', '人员账号管理'));
      const select = el('select', 'fh-auth-input');
      const fresh = el('option', '', '创建新账号'); fresh.value = ''; select.append(fresh);
      for (const p of people) { const opt = el('option', '', `${p.displayName} (${p.username}) ${p.enabled ? '' : '已停用'}`); opt.value = p.username; select.append(opt); }
      const username = el('input', 'fh-auth-input'); username.placeholder = '用户名';
      const displayName = el('input', 'fh-auth-input'); displayName.placeholder = '姓名';
      const enabled = el('input'); enabled.type = 'checkbox'; enabled.checked = true;
      const enabledLabel = el('label', 'fh-check-inline', '账号启用'); enabledLabel.prepend(enabled);
      const roleBox = el('div', 'fh-role-grid');
      const roleInputs = (this.nativeStatus.access.roles || []).map(r => {
        const input = el('input'); input.type = 'checkbox';
        const label = el('label', 'fh-role-chip', r.label); label.prepend(input); roleBox.append(label);
        return {input, id: r.id};
      });
      const password = el('input', 'fh-auth-input'); password.type = 'password'; password.autocomplete = 'new-password'; password.placeholder = '创建初始口令 / 重置口令（至少 8 位）';
      select.onchange = () => {
        const p = people.find(p => p.username === select.value);
        username.value = p?.username || ''; username.disabled = Boolean(p);
        displayName.value = p?.displayName || ''; enabled.checked = p?.enabled ?? true; password.value = '';
        for (const r of roleInputs) r.input.checked = p?.roles.includes(r.id) || false;
      };
      const save = el('button', 'fh-foot-btn is-primary', '保存账号与职别'); save.type = 'button';
      save.onclick = async () => {
        try {
          await nativeFactoryBridge.managePerson({username: username.value, displayName: displayName.value, enabled: enabled.checked, roles: roleInputs.filter(r => r.input.checked).map(r => r.id), password: select.value ? null : password.value});
          password.value = ''; dlg.remove(); await this._syncNativeStatus(); this.render();
        } catch (err) { password.value = ''; this._toast(String(err?.message || err), 'error'); }
      };
      const reset = el('button', 'fh-foot-btn', '重置选中账号口令'); reset.type = 'button';
      reset.onclick = async () => {
        try {
          if (!select.value) throw new Error('请选择已有账号');
          const result = await nativeFactoryBridge.setUserPin(select.value, password.value);
          password.value = ''; this._applyNativeStatus(result); dlg.remove(); this.render();
        } catch (err) { password.value = ''; this._toast(String(err?.message || err), 'error'); }
      };
      const close = el('button', 'fh-foot-btn', '关闭'); close.type = 'button'; close.onclick = () => { password.value = ''; dlg.remove(); };
      const actions = el('div', 'fh-modal-actions'); actions.append(save, reset, close);
      card.append(select, username, displayName, enabledLabel, roleBox, password, actions); dlg.append(card); this.shell.append(dlg);
    } catch (err) { this._toast(String(err?.message || err), 'error'); }
  }

  _openAuthModal() {
    const dlg = el('div', 'fh-modal-backdrop');
    const card = el('div', 'fh-modal-card');
    const curRole = ROLE_LABELS[this.authSession?.role] || '操作员';
    card.append(
      el('h3', '', `权限认证 (当前：${curRole})`),
      el('p', 'fh-muted', '口令采用加盐迭代 SHA-256 存储，默认 10 分钟无操作自动回落为操作员。请使用已分配职别的个人账号。'),
    );
    if (this.nativeAvailable && this.nativeStatus?.access?.needsBootstrap) {
      const bootRow = el('div', 'fh-bootstrap-banner');
      bootRow.append(el('p', '', '本机尚未初始化任何个人账号，请先创建首位「设备管理员」。'));
      const bootBtn = el('button', 'fh-touch-btn is-primary', '首次初始化设备管理员');
      bootBtn.type = 'button';
      bootBtn.onclick = () => { dlg.remove(); this._openBootstrapAdminModal(); };
      bootRow.append(bootBtn);
      card.append(bootRow);
    }
    const form = el('div', 'fh-auth-form');
    const userSel = el('input', 'fh-auth-input');
    userSel.placeholder = '个人用户名';
    userSel.autocomplete = 'username';
    const passIn = el('input', 'fh-auth-input');
    passIn.type = 'password';
    passIn.autocomplete = 'current-password';
    passIn.placeholder = '输入口令 (PIN)';
    form.append(userSel, passIn);

    const row = el('div', 'fh-modal-actions');
    const loginBtn = el('button', 'fh-touch-btn is-primary', '登录认证');
    loginBtn.type = 'button';
    loginBtn.onclick = async () => {
      try {
        if (this.nativeAvailable) {
          const status = await nativeFactoryBridge.login(userSel.value, passIn.value);
          passIn.value = '';
          this._applyNativeStatus(status);
        } else {
          throw new Error('浏览器预览无法认证真实个人账号，请在原生终端登录');
        }
        dlg.remove();
        this.render();
        this._toast(`已登录：${ROLE_LABELS[this.authSession.role] || this.authSession.role}`, 'ok');
      } catch (err) {
        passIn.value = '';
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
    userSel.focus();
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

    // ── Top Industrial Touch Header (Pure Identity + Read-Only Machine State + Navigation) ──
    this.topbar = el('header', 'fh-topbar');
    const brand = el('div', 'fh-brand');
    brand.append(
      el('span', 'fh-brand-tag', this.nativeAvailable ? 'NATIVE 2D HMI' : 'FACTORY HMI'),
      el('strong', 'fh-recipe-name', `${this.bundle.manifest.name} · v${this.bundle.manifest.version}`),
    );
    this.stateBadgeEl = el('span', 'fh-state-badge is-ready', '就绪 READY');
    this.compileBadgeBtn = el('button', 'fh-compile-badge', '⚠ 方案未编译');
    this.compileBadgeBtn.type = 'button';
    this.compileBadgeBtn.hidden = true;
    this.compileBadgeBtn.onclick = () => {
      if (this.schemeCompilation?.canQuickRebind && this.onQuickCompile) {
        void this._triggerQuickCompile({retryPreview: this._hasActiveParamOverrides()});
      } else {
        this._openCompileErrorModal();
      }
    };
    this.hwPlcLedEl = el('span', 'fh-hw-led', 'PLC ●');
    this.hwPlcLedEl.hidden = true;
    this.hwCamLedEl = el('span', 'fh-hw-led', '相机 ●');
    this.hwCamLedEl.hidden = true;
    brand.append(this.stateBadgeEl, this.compileBadgeBtn, this.hwPlcLedEl, this.hwCamLedEl);

    this.nav = el('nav', 'fh-nav');
    this.nav.setAttribute('role', 'tablist');
    this.tabBtns = new Map();
    for (const [id, label] of [
      ['monitor', '主监控'],
      ['setup', '模板配置'],
      ['replay', '回测 & SPC'],
      ['manual', '验机 & 运维'],
      ['settings', '设置'],
    ]) {
      const btn = el('button', 'fh-tab', label);
      btn.type = 'button';
      btn.dataset.tab = id;
      btn.onclick = () => {
        if (id === 'setup') this.setupDetailOpen = false;
        this.activeTab = id;
        this.render();
        if (id === 'setup') {
          if (this.selectedWorkpieceId) this.canvasSetup.focusSelection();
          else this.canvasSetup.fit();
        } else if (id === 'monitor') {
          this.canvasMonitor.fit();
        }
      };
      this.tabBtns.set(id, btn);
      this.nav.append(btn);
    }

    // Hidden recipe file picker owned by Settings -> 本机配方库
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

    // Hidden PLC point-table CSV / machineSpec JSON picker owned by 验机 & 运维 -> 设备与机构手动
    this.machineSpecInput = el('input', '');
    this.machineSpecInput.type = 'file';
    this.machineSpecInput.accept = '.csv,.tsv,.json,.txt';
    this.machineSpecInput.hidden = true;
    this.machineSpecInput.onchange = async () => {
      const file = this.machineSpecInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        let nextSpec = null;
        let summary = '';
        if (file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('{')) {
          const parsed = JSON.parse(text);
          nextSpec = normalizeMachineSpec(parsed.machineSpec || parsed.contracts?.machineSpec || parsed);
          if (!nextSpec) throw new Error('JSON 中未找到有效的 machineSpec 硬件配置');
          summary = `已载入：${nextSpec.cameras.length} 相机 · ${nextSpec.lights.length} 光源 · ${nextSpec.cylinders.length} 气缸 · ${nextSpec.axes.length} 电缸`;
        } else {
          const res = parsePlcPointTableCsv(text);
          if (!res.ok) throw new Error(res.error || '点表解析失败');
          nextSpec = res.machineSpec;
          summary = res.summary;
        }
        this._applyMachineSpec(nextSpec, summary);
      } catch (err) {
        this._toast(`导入硬件配置失败：${err.message}`, 'error');
      }
      this.machineSpecInput.value = '';
    };

    const rightControls = el('div', 'fh-topbar-right');
    rightControls.append(this.importInput, this.machineSpecInput);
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
      this.manualSubTab = 'alarms';
      this.alarmFilter = 'all';
      this.alarmPage = 0;
      this.selectedAlarmCode = this.focusedAlarmCode;
      this.activeTab = 'manual';
      this.render();
    };

    // ── Main Content Panes ──
    this.stage = el('main', 'fh-stage');
    this.paneMonitor = el('section', 'fh-pane fh-pane-monitor');
    this.paneSetup = el('section', 'fh-pane fh-pane-setup');
    this.paneReplay = el('section', 'fh-pane fh-pane-replay fh-light-surface');
    this.paneManual = el('section', 'fh-pane fh-pane-manual fh-light-surface');
    this.paneSettings = el('section', 'fh-pane fh-pane-settings fh-pane-manual fh-light-surface');
    this.stage.append(this.paneMonitor, this.paneSetup, this.paneReplay, this.paneManual, this.paneSettings);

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

  async _toggleSaveMode() {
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
  }

  _applyMachineSpec(spec, toastText = '已更新设备硬件配置') {
    const normalized = normalizeMachineSpec(spec);
    this.bundle.contracts.machineSpec = normalized || undefined;
    this.machine.resetFromSpec(normalized);
    this.hardwareCylPage = 0;
    this.hardwareAxisId = normalized?.axes?.[0]?.id || null;
    this.hardwareSubTab = normalized?.cylinders?.length
      ? 'cylinders'
      : normalized?.axes?.length
        ? 'axes'
        : 'vision';
    this.render();
    this._toast(toastText, 'ok');
  }

  _syncTopbarCompileBadge() {
    if (!this.compileBadgeBtn) return;
    const comp = this.schemeCompilation;
    if (!comp?.hasScheme || comp.ok) {
      this.compileBadgeBtn.hidden = true;
      return;
    }
    this.compileBadgeBtn.hidden = false;
    this.compileBadgeBtn.className = `fh-compile-badge${comp.canQuickRebind ? ' is-rebindable' : ' is-error'}`;
    this.compileBadgeBtn.textContent = comp.canQuickRebind
      ? '⚠ 方案待重编 · 点此编译'
      : `⚠ 方案未编译 (${comp.errors?.length || 1})`;
    this.compileBadgeBtn.title = comp.summary || '当前方案未通过编译，点击查看原因或重新编译';
  }

  async _triggerQuickCompile({retryPreview = false} = {}) {
    if (typeof this.onQuickCompile !== 'function') {
      this._openCompileErrorModal();
      return;
    }
    this.paramPreviewState = {status: 'computing', text: '⟳ 正在重新编译方案…'};
    this._renderSetupPreviewHud();
    try {
      const res = await this.onQuickCompile();
      if (res?.compilation) {
        this.schemeCompilation = res.compilation;
      } else if (res?.ok) {
        this.schemeCompilation = {hasScheme: true, ok: true, errors: [], canQuickRebind: false, summary: ''};
      }
      this._syncTopbarCompileBadge();
      if (res?.ok) {
        this._toast(res.text || '方案已重新编译通过', 'ok');
        this.paramPreviewState = null;
        this._renderSetupPreviewHud();
        if (retryPreview && this._hasActiveParamOverrides()) {
          this._scheduleLiveParamPreview(this.activeTunableParam, {immediate: true});
        }
      } else {
        this.paramPreviewState = {
          status: 'error',
          compileError: true,
          canQuickRebind: false,
          errors: res?.errors || this.schemeCompilation?.errors || [],
          text: `⚠ ${res?.text || '方案编译未通过'}`,
        };
        this._renderSetupPreviewHud();
        this._openCompileErrorModal();
      }
    } catch (err) {
      this.paramPreviewState = {
        status: 'error',
        compileError: true,
        canQuickRebind: Boolean(this.schemeCompilation?.canQuickRebind),
        errors: this.schemeCompilation?.errors || [],
        text: `⚠ 快速编译失败：${err?.message || err}`,
      };
      this._renderSetupPreviewHud();
    }
  }

  _openCompileErrorModal() {
    const comp = this.schemeCompilation;
    const errors = comp?.errors || this.paramPreviewState?.errors || [];
    const dlg = el('div', 'fh-modal-backdrop');
    const card = el('div', 'fh-modal-card');
    card.append(
      el('h3', '', comp?.canQuickRebind ? '方案待重新编译（本体已更新）' : `方案未编译（${errors.length || 1} 项错误）`),
      el('p', 'fh-muted', comp?.summary || '当前方案未通过结构或共同理解编译校验，实时调参与产线运行已暂停。'),
    );
    if (errors.length) {
      const list = el('div', 'fh-compile-err-list');
      for (const err of errors.slice(0, 6)) {
        const row = el('div', 'fh-compile-err-item');
        row.append(
          el('strong', '', `${err.code || 'ERROR'}${err.path ? ` · ${err.path}` : ''}`),
          el('div', '', err.message || '方案校验失败'),
        );
        if (err.hint) row.append(el('div', 'fh-muted', err.hint));
        list.append(row);
      }
      card.append(list);
    }
    const row = el('div', 'fh-modal-foot');
    if (comp?.canQuickRebind && this.onQuickCompile) {
      const quickBtn = el('button', 'fh-foot-btn is-primary', '⚡ 一键重新编译');
      quickBtn.type = 'button';
      quickBtn.onclick = async () => {
        dlg.remove();
        await this._triggerQuickCompile({retryPreview: this._hasActiveParamOverrides()});
      };
      row.append(quickBtn);
    }
    if (this.onSendCompileFixToAgent) {
      const fixBtn = el('button', `fh-foot-btn${comp?.canQuickRebind ? '' : ' is-primary'}`, '返回 Studio 交给 Agent 修复');
      fixBtn.type = 'button';
      fixBtn.onclick = () => {
        dlg.remove();
        this.onSendCompileFixToAgent(errors);
      };
      row.append(fixBtn);
    } else if (this.onBackToStudio) {
      const backBtn = el('button', 'fh-foot-btn is-primary', '返回 Studio 检查');
      backBtn.type = 'button';
      backBtn.onclick = () => {
        dlg.remove();
        this.onBackToStudio();
      };
      row.append(backBtn);
    }
    const closeBtn = el('button', 'fh-foot-btn', '关闭');
    closeBtn.type = 'button';
    closeBtn.onclick = () => dlg.remove();
    row.append(closeBtn);
    card.append(row);
    dlg.append(card);
    this.shell.append(dlg);
  }

  _syncTopbarHardwareLeds() {
    if (!this.hwPlcLedEl || !this.hwCamLedEl) return;
    const hasHw = this.machine?.hasHardware();
    if (!hasHw) {
      this.hwPlcLedEl.hidden = true;
      this.hwCamLedEl.hidden = true;
      return;
    }
    const spec = this.machine.spec;
    if (spec.plc?.enabled) {
      this.hwPlcLedEl.hidden = false;
      const ok = this.machine.plc.connected && !this.machine.plc.estop && !this.machine.plc.doorOpen;
      this.hwPlcLedEl.className = `fh-hw-led is-${!this.machine.plc.connected || this.machine.plc.estop ? 'err' : ok ? 'ok' : 'warn'}`;
      this.hwPlcLedEl.textContent = this.machine.plc.estop ? '急停 ●' : this.machine.plc.connected ? 'PLC ●' : 'PLC 断线';
    } else {
      this.hwPlcLedEl.hidden = true;
    }
    if (spec.cameras?.length) {
      this.hwCamLedEl.hidden = false;
      const total = spec.cameras.length;
      const online = spec.cameras.filter(c => this.machine.cameras.get(c.id)?.connected).length;
      this.hwCamLedEl.className = `fh-hw-led is-${online === total ? 'ok' : online === 0 ? 'err' : 'warn'}`;
      this.hwCamLedEl.textContent = online === total ? `相机 ${online}/${total} ●` : `相机 ${online}/${total}`;
    } else {
      this.hwCamLedEl.hidden = true;
    }
  }

  async _resetAlarms() {
    const hadFault = Boolean(this.faultSimulation) || this.machineState === 'FAULT' || Boolean(this.nativeStatus?.activeAlarms?.length);
    this.faultSimulation = null;
    this.focusedAlarmCode = null;
    this.machine?.resetHardwareFaults();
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
    this._recipeIdentity = null;
    this.parameterGuideOpen.clear();
    this.replayPool = buildReplayPool(nextBundle);
    this.sampleIdx = 0;
    this.committedConfig = {tolerances: {}, paramOverrides: {}};
    this.draftConfig = {tolerances: {}, paramOverrides: {}};
    this.templateWorkpieceId = null;
    this.selectedWorkpieceId = null;
    this.workpieceFilter = 'all';
    this.selectedCheckId = nextBundle.contracts.output.checks[1]?.id || nextBundle.contracts.output.checks[0]?.id || null;
    this.setupDetailOpen = false;
    this.setupFlowOpen = false;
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
    this.machine.resetFromSpec(nextBundle?.contracts?.machineSpec || null);
    this.hardwareCylPage = 0;
    this.hardwareAxisId = nextBundle?.contracts?.machineSpec?.axes?.[0]?.id || null;
    this._resetShiftStats();
    this._seedInitialEvent();
    this._buildShell();
    if (this.nativeStatus) this._applyNativeStatus(this.nativeStatus);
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
    const uncompiled = Boolean(this.schemeCompilation?.hasScheme && !this.schemeCompilation.ok);
    const st = this.paramPreviewState || (uncompiled ? {
      status: 'error',
      compileError: true,
      canQuickRebind: Boolean(this.schemeCompilation.canQuickRebind),
      errors: this.schemeCompilation.errors || [],
      text: `⚠ ${this.schemeCompilation.canQuickRebind ? '方案待重编' : '方案未编译'}：${this.schemeCompilation.summary || '请先编译方案'}`,
    } : null);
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
      if (st.compileError) {
        if (st.canQuickRebind && this.onQuickCompile) {
          const quickBtn = el('button', 'fh-preview-action-btn is-primary', '⚡ 一键重新编译');
          quickBtn.type = 'button';
          quickBtn.onclick = () => void this._triggerQuickCompile({retryPreview: this._hasActiveParamOverrides()});
          this.setupPreviewHud.append(quickBtn);
        } else if (this.onSendCompileFixToAgent) {
          const fixBtn = el('button', 'fh-preview-action-btn is-primary', '交给 Agent 修复');
          fixBtn.type = 'button';
          fixBtn.onclick = () => this.onSendCompileFixToAgent(st.errors || this.schemeCompilation?.errors || []);
          this.setupPreviewHud.append(fixBtn);
        } else if (this.onBackToStudio) {
          const backBtn = el('button', 'fh-preview-action-btn', '查看原因');
          backBtn.type = 'button';
          backBtn.onclick = () => this._openCompileErrorModal();
          this.setupPreviewHud.append(backBtn);
        }
      }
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
          const isCompileErr = res?.code === 'SCHEME_COMPILE_FAILED';
          if (isCompileErr) {
            this.schemeCompilation = {
              hasScheme: true,
              ok: false,
              canQuickRebind: Boolean(res.canQuickRebind),
              errors: res.errors || [],
              summary: (res.reason || '').replace(/^方案未编译：/, ''),
            };
            this._syncTopbarCompileBadge();
          }
          this.paramPreviewState = {
            status: res?.mode === 'static' ? 'static' : 'error',
            compileError: isCompileErr,
            canQuickRebind: Boolean(res?.canQuickRebind),
            errors: res?.errors || [],
            text: res?.reason ? `⚠ ${res.reason}` : '⚠ 实算预览未返回结果',
          };
          this._renderSetupPreviewHud();
        }
      } catch (err) {
        if (seq !== this._previewSeq || ctrl.signal.aborted) return;
        const isCompileErr = err?.code === 'SCHEME_COMPILE_FAILED';
        this.paramPreviewState = {
          status: 'error',
          compileError: isCompileErr,
          canQuickRebind: Boolean(this.schemeCompilation?.canQuickRebind),
          errors: err?.audit?.errors || this.schemeCompilation?.errors || [],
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
    this.paneSettings.hidden = this.activeTab !== 'settings';

    const sample = this.currentSample();
    const evaluation = this._evaluate(sample, this.draftConfig);

    // Sync passive global status indicator & conditional active alarm strip
    if (this.stateBadgeEl) {
      const sm = MACHINE_STATE_META[this.machineState] || MACHINE_STATE_META.READY;
      this.stateBadgeEl.textContent = sm.label;
      this.stateBadgeEl.className = `fh-state-badge is-${sm.tone}`;
    }
    this._syncTopbarCompileBadge();
    this._syncTopbarHardwareLeds();
    const nativeAlarms = this.nativeStatus?.activeAlarms || [];
    const mergedAlarms = [...nativeAlarms, ...evaluation.alarms];

    if (mergedAlarms.length) {
      const top = mergedAlarms[0];
      this.focusedAlarmCode = top.code;
      this.alarmStrip.hidden = false;
      this.alarmStrip.className = `fh-alarm-strip is-${(top.severity || 'WARN').toLowerCase()}`;
      this.alarmStrip.textContent = `[报警] ${top.code} ${top.title}${top.detail ? ` (${top.detail})` : ''}  |  共 ${mergedAlarms.length} 条  [查看排障]`;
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
    else if (this.activeTab === 'settings') this.renderPeopleSettings();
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
    this.setupFlowBar.hidden = !this.setupFlowOpen;
    if (!this.setupFlowOpen) return;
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

    // 3. Clean NG Breakdown Pareto: 100% Stacked Bar + Top-3 (with current-defect pin) + "其余 N 类" Modal
    const pareto = el('div', 'fh-ng-pareto');
    const paretoHead = el('div', 'fh-pareto-head');
    const ngRows = [...this.shiftStats.ngByReason.values()].sort((a, b) => b.count - a.count);
    const titleSuffix = ngRows.length > 4 ? ` · ${ngRows.length} 类` : '';
    paretoHead.append(el('span', 'fh-pareto-title', `各 NG 占比（共 ${this.shiftStats.ng} 件${titleSuffix}）`));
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

    if (!ngRows.length) {
      pareto.append(el('div', 'fh-pareto-empty', '✓ 本班次暂无不良记录'));
    } else {
      const denom = Math.max(1, this.shiftStats.ng);
      const PARETO_COLORS = ['#ef4444', '#f59e0b', '#38bdf8', '#a78bfa'];
      const OTHER_COLOR = '#64748b';

      let visibleRows = ngRows;
      let restRows = [];
      let currentPinned = false;
      if (ngRows.length > 4) {
        const curIdx = curDefect ? ngRows.findIndex(r => r.id === curDefect.id) : -1;
        if (curIdx >= 3) {
          // Pin the active long-tail defect to row #1 so the operator immediately sees why this piece failed
          visibleRows = [ngRows[curIdx], ngRows[0], ngRows[1]];
          restRows = ngRows.filter((_, i) => i !== curIdx && i !== 0 && i !== 1);
          currentPinned = true;
        } else {
          visibleRows = ngRows.slice(0, 3);
          restRows = ngRows.slice(3);
        }
      }

      // 100% Stacked Distribution Strip (visual concentration of all classes at a glance)
      const stackBar = el('div', 'fh-pareto-stack');
      stackBar.setAttribute('aria-label', '全部 NG 分类占比分布条');
      visibleRows.forEach((item, idx) => {
        const seg = el('span', 'fh-pareto-seg');
        const pct = (item.count / denom) * 100;
        seg.style.width = `${Math.max(1.5, pct)}%`;
        seg.style.backgroundColor = PARETO_COLORS[idx % PARETO_COLORS.length];
        seg.title = `${item.label}：${item.count} 件 (${pct.toFixed(1)}%)`;
        stackBar.append(seg);
      });
      if (restRows.length) {
        const restCount = restRows.reduce((s, r) => s + r.count, 0);
        const restPct = (restCount / denom) * 100;
        const seg = el('span', 'fh-pareto-seg is-other');
        seg.style.width = `${Math.max(1.5, restPct)}%`;
        seg.style.backgroundColor = OTHER_COLOR;
        seg.title = `其余 ${restRows.length} 类：${restCount} 件 (${restPct.toFixed(1)}%)`;
        stackBar.append(seg);
      }
      pareto.append(stackBar);

      const list = el('div', 'fh-pareto-list');
      visibleRows.forEach((item, idx) => {
        const pct = (item.count / denom) * 100;
        const isCurrent = curDefect?.id === item.id;
        const color = PARETO_COLORS[idx % PARETO_COLORS.length];
        const row = el('button', `fh-pareto-row${isCurrent ? ' is-current' : ''}`);
        row.type = 'button';
        const top = el('div', 'fh-pareto-row-top');
        const nameWrap = el('span', 'fh-pareto-name-wrap');
        const swatch = el('span', 'fh-pareto-swatch');
        swatch.style.backgroundColor = color;
        nameWrap.append(
          swatch,
          el('span', 'fh-pareto-name', item.label),
          ...(isCurrent ? [el('span', 'fh-pareto-cur-tag', currentPinned ? '当前·长尾' : '当前')] : []),
        );
        top.append(
          nameWrap,
          el('span', 'fh-pareto-stat', `${item.count} 件 · ${pct.toFixed(0)}%`),
        );
        const track = el('div', 'fh-pareto-track');
        const fill = el('div', `fh-pareto-fill${isCurrent ? ' is-current' : ''}`);
        fill.style.width = `${Math.max(4, pct)}%`;
        fill.style.backgroundColor = color;
        track.append(fill);
        row.append(top, track);
        row.onclick = () => {
          this.sampleIdx = item.sampleIdx;
          this.activeTab = 'setup';
          this.render();
        };
        list.append(row);
      });

      if (restRows.length) {
        const restTotal = restRows.reduce((s, r) => s + r.count, 0);
        const restPct = (restTotal / denom) * 100;
        const otherRow = el('button', 'fh-pareto-row fh-pareto-other-row');
        otherRow.type = 'button';
        const top = el('div', 'fh-pareto-row-top');
        const nameWrap = el('span', 'fh-pareto-name-wrap');
        const swatch = el('span', 'fh-pareto-swatch');
        swatch.style.backgroundColor = OTHER_COLOR;
        nameWrap.append(swatch, el('span', 'fh-pareto-name', `其余 ${restRows.length} 类瑕疵`));
        top.append(nameWrap, el('span', 'fh-pareto-stat is-other', `${restTotal} 件 · ${restPct.toFixed(0)}%  展开 ›`));
        const track = el('div', 'fh-pareto-track');
        const fill = el('div', 'fh-pareto-fill');
        fill.style.width = `${Math.max(4, restPct)}%`;
        fill.style.backgroundColor = OTHER_COLOR;
        track.append(fill);
        otherRow.append(top, track);
        otherRow.onclick = () => this._openNgParetoModal(ngRows, denom, curDefect);
        list.append(otherRow);
      }
      pareto.append(list);
    }
    this.monRight.append(pareto);

    // 4. Production Line Context Strip (Single owner of LOT & PackML Machine State on Main Monitor)
    const sm = MACHINE_STATE_META[this.machineState] || MACHINE_STATE_META.READY;
    const opsStrip = el('div', 'fh-mon-ops-bar');
    const lotBtn = el('button', 'fh-lot-pill', `LOT: ${this.currentLotId}`);
    lotBtn.type = 'button';
    lotBtn.title = '切换生产批次号 (LOT)';
    lotBtn.onclick = () => this._openLotKeypad();
    const stateBtn = el('button', `fh-state-pill is-${sm.tone}`, sm.label);
    stateBtn.type = 'button';
    stateBtn.title = '切换运行状态 (PackML)';
    stateBtn.onclick = () => this._openStateMenu();
    const detailBtn = el('button', 'fh-mon-link', '判定详情 →');
    detailBtn.type = 'button';
    detailBtn.onclick = () => {
      this.activeTab = 'setup';
      this.render();
    };
    opsStrip.append(lotBtn, stateBtn, detailBtn);
    this.monRight.append(opsStrip);

    // 5. Large Gloved-Touch Controls (PackML + Whole-Machine Init/Home when hardware declared + Single-Owner Fault Reset)
    const hasHw = this.machine?.hasHardware();
    const safety = hasHw ? this.machine.safetySummary(this.machineState) : {autoAllowed: true, autoBlockers: [], blockers: []};
    if (hasHw && safety.autoBlockers.length) {
      const safetyNote = el('div', `fh-mon-safety-strip is-${safety.blockers.length ? 'err' : 'warn'}`, `⚠ ${safety.autoBlockers.join(' · ')}`);
      this.monRight.append(safetyNote);
    }

    const actionsWrap = el('div', 'fh-mon-actions-wrap');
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
      if (hasHw && !safety.autoAllowed) {
        this._toast(`无法启动自动运行：${safety.autoBlockers[0]}`, 'error');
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

    const nativeAlarms = this.nativeStatus?.activeAlarms || [];
    const mergedAlarms = [...nativeAlarms, ...ev.alarms];
    const isFaulted = this.machineState === 'FAULT' || ev.outcome === 'FAULT' || mergedAlarms.some(a => a.stopLine);
    const resetBtn = el('button', `fh-touch-btn fh-reset-alarm-btn${isFaulted ? ' is-alert' : ''}`, isFaulted ? '错误复位（解除停线联锁）' : '错误复位');
    resetBtn.type = 'button';
    resetBtn.disabled = this.nativeAvailable && !this._can('maintenance.perform');
    resetBtn.onclick = () => this._resetAlarms();

    if (hasHw && this.machine.requiresHoming()) {
      const bottomRow = el('div', 'fh-mon-bottom-pair');
      const homed = this.machine.plc.homed;
      const homing = this.machine.plc.homing;
      const initBtn = el(
        'button',
        `fh-touch-btn fh-init-home-btn${homing ? ' is-moving' : homed ? ' is-homed' : ''}`,
        homing ? '正在回原点…' : homed ? '✓ 已初始化' : '整机初始化 / 回原点',
      );
      initBtn.type = 'button';
      initBtn.disabled = homing || this.autoRunning;
      initBtn.onclick = () => {
        const res = this.machine.commandInitializeMachine(this.machineState);
        if (!res.ok) this._toast(res.reason, 'error');
        else this._toast('已向 PLC 下发整机初始化 / 回原点指令', 'info');
      };
      bottomRow.append(initBtn, resetBtn);
      actionsWrap.append(actions, bottomRow);
    } else {
      actionsWrap.append(actions, resetBtn);
    }
    this.monRight.append(actionsWrap);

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
    // Fault-injection drills live in 验机 & 运维 (Manual), never cluttering the top of Template Setup.
    // Only show a slim safety notice if an engineer explicitly activated a drill and switched back here.
    if (!this.faultSimulation) {
      this.setupSimBar.hidden = true;
      return;
    }
    this.setupSimBar.hidden = false;
    this.setupSimBar.append(el('span', 'fh-sim-lbl', '⚠ 当前处于异常演练模拟态（非真实检测）'));
    const exitBtn = el('button', 'fh-sim-pill', '退出模拟，恢复正常实算');
    exitBtn.type = 'button';
    exitBtn.onclick = () => {
      this.faultSimulation = null;
      this.render();
    };
    this.setupSimBar.append(exitBtn);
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
      subtitle: sanitizeFieldDescription(res.check.description, '') || '点击确认立即重判并更新画布公差带',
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
        b.onclick = () => { this.checkFilter = fid; this.setupListPage = 0; this.renderSetupRight(); };
        filterRow.append(b);
      }
      head.append(filterRow);
    }
    this.setupRight.append(head);

    const cardsWrap = el('div', 'fh-check-list');
    const lintErrors = (this.bundle.contracts?.lintIssues || []).filter(i => i.severity === 'error');
    if (lintErrors.length && !isDetailView) {
      const lintBox = el('div', 'fh-wp-detail-card is-fault');
      lintBox.dataset.lintBanner = 'true';
      lintBox.append(
        el('div', 'fh-wp-detail-note', `⚠ 配方配置提醒 (${lintErrors.length} 项)：${lintErrors[0].message}`),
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

        if (res.instances.length > 0 && res.status !== 'BLOCKED_UPSTREAM') {
          const instWrap = el('div', 'fh-inst-list');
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
          tolHead.append(el('span', 'fh-editor-title', '上下限公差（点击数值可输入，即时生效）'));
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
          tunBox.append(el('div', 'fh-editor-title', '算法参数调节（拖动或点数值，左图实时预览）'));
          for (const t of linkedTunables) {
            const getCurVal = () => this.draftConfig.paramOverrides[t.paramPath] ?? t.defaultValue;
            const val = getCurVal();
            const row = el('div', 'fh-tunable-item');
            const top = el('div', 'fh-tunable-top');
            const formatValBtn = v => `${v} ${t.unit || ''}  [${t.min}..${t.max}] ⌨`;
            const valBtn = el('button', 'fh-tunable-val-btn', formatValBtn(val));
            valBtn.type = 'button';
            const slider = el('input', 'fh-slider');
            valBtn.disabled = slider.disabled = !this._can('recipe.edit');
            const applyVal = (next, {fromSliderDrag = false} = {}) => {
              if (!this._can('recipe.edit')) { this._toast('需要工艺工程师权限编辑草稿', 'error'); return; }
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

        const rawDesc = String(res.check.description || '').trim();
        const fieldDesc = sanitizeFieldDescription(rawDesc, '');
        const studioDesc = res.check.studioDescription || (rawDesc && rawDesc !== fieldDesc ? rawDesc : '');
        if (fieldDesc) {
          body.append(el('p', 'fh-check-desc', `规格说明：${fieldDesc}`));
        }
        const parameterGuide = buildParameterGuide(this.bundle, res.check, this.parameterGuideOpen);
        if (parameterGuide) body.append(parameterGuide);

        const sample = this.currentSample();
        const evidence = sample?.stepEvidence?.[res.check.nodeId];
        const boundMeasurement = measurementDefinitionValid(res.check);
        const selected = res.instances.find(i => i.instanceId === this.selectedInstanceId) || res.worstInstance;
        const measurement = boundMeasurement ? checkMeasurementEvidence(sample, res.check, selected) : null;
        const effectiveStatus = boundMeasurement ? (selected?.status || res.status) : res.status;
        const esm = STATE_META[effectiveStatus] || STATE_META.MONITOR;
        const linkedIds = new Set(res.instances.flatMap(i => [i.overlayId, i.datumOverlayId]).filter(Boolean));
        const geometries = boundMeasurement ? (measurement ? measurementOverlays(measurement) : []) : (sample?.overlays || []).filter(o =>
          (linkedIds.has(o.id) || o.checkId === res.checkId)
          && (!activeWp || o.workpieceId === activeWp.instanceId)
          && resultGeometryPoints(o.geometry).length > 0);
        const hasVisual = geometries.length > 0 && !['BLOCKED_UPSTREAM', 'FAULT', 'NOT_FOUND'].includes(effectiveStatus);
        const rawTargetLabel = selected?.subFeature || selected?.label || '';
        const cleanTargetLabel = activeWp
          ? rawTargetLabel.replace(new RegExp(`^${activeWp.instanceId}\\s*[·:]\\s*`, 'i'), '')
          : rawTargetLabel;

        const visual = el('section', 'fh-step-evidence');
        visual.dataset.nodeId = res.check.nodeId || '';
        visual.dataset.imageId = sample?.id || '';
        visual.dataset.runId = evidence?.runId || '';

        const summaryRow = el('div', 'fh-evidence-summary');
        const summaryMain = el('span', 'fh-evidence-text');
        if (hasVisual && measurement) {
          const prefix = cleanTargetLabel ? `${cleanTargetLabel} · ` : '';
          summaryMain.textContent = `${prefix}实测 ${measurement.value} ${measurement.unit} · 公差 ${formatLimitSpec(res.tolerance, res.check.unit)}`;
        } else if (hasVisual) {
          summaryMain.textContent = '左图已标出当前检测位置，点击上方目标可切换核对';
        } else if (effectiveStatus === 'NOT_FOUND') {
          summaryMain.textContent = '当前图片未检出该目标';
        } else if (effectiveStatus === 'BLOCKED_UPSTREAM') {
          summaryMain.textContent = '前置定位未通过，本项未执行';
        } else if (effectiveStatus === 'FAULT') {
          summaryMain.textContent = '当前图片执行异常，请检查图像或参数';
        } else {
          summaryMain.textContent = '当前图片暂无可核对标线';
        }
        summaryRow.append(summaryMain, el('span', `fh-evidence-pill is-${esm.tone}`, esm.label));
        visual.append(summaryRow);

        const stepNode = this.bundle.pipeline?.nodes?.find(n => n.id === res.check.nodeId);
        const diag = el('details', 'fh-diag-details');
        diag.append(el('summary', '', '技术溯源（开发 / 排障用）'));
        const diagBody = el('div', 'fh-diag-body');
        if (studioDesc) {
          diagBody.append(el('div', '', `研发规格原文：${studioDesc}`));
        }
        diagBody.append(
          el('div', '', `样本图片：${sample?.name || sample?.id || '—'}`),
          el('div', '', `所属步骤：${stepNode?.title || res.check.nodeId || '—'}${stepNode?.title && res.check.nodeId ? ` (${res.check.nodeId})` : ''}`),
          el('div', '', `运行记录：${evidence?.runId || '未记录'} · ${effectiveStatus}`),
        );
        if (hasVisual && measurement) {
          diagBody.append(el('div', '', `量测明细：${measurement.label || selected?.label || '—'} · ${measurement.value} ${measurement.unit} · ${formatLimitSpec(res.tolerance, res.check.unit)} · ${effectiveStatus} · ${geometries.map(o => o.label).join(' / ')}`));
        } else if (hasVisual) {
          diagBody.append(el('div', '', `叠加图层：${geometries.map(o => o.label || o.id).join(' / ')}`));
        } else if (boundMeasurement) {
          diagBody.append(el('div', '', `状态说明：${effectiveStatus} · 缺少当前目标的可校验量测证据`));
        }
        if (evidence) {
          diagBody.append(el('pre', 'fh-diag-json', JSON.stringify(evidence.result ?? null, null, 2)));
        }
        diag.append(diagBody);
        visual.append(diag);
        body.append(visual);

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

    const filteredChecks = [];
    scopedCheckResults.forEach((res, resIdx) => {
      if (this.checkFilter === 'focus' && !this.focusCheckIds.has(res.checkId)) return;
      if (this.checkFilter === 'abnormal' && !['NG', 'NOT_FOUND', 'FAULT'].includes(res.status)) return;
      if (this.checkFilter === 'blocked' && res.status !== 'BLOCKED_UPSTREAM') return;
      filteredChecks.push({res, resIdx});
    });
    const setupPageSize = 5;
    const setupTotalPages = Math.max(1, Math.ceil(filteredChecks.length / setupPageSize));
    if (this.setupListPage >= setupTotalPages) this.setupListPage = setupTotalPages - 1;
    const pageSlice = filteredChecks.slice(this.setupListPage * setupPageSize, (this.setupListPage + 1) * setupPageSize);
    for (const {res, resIdx} of pageSlice) {
      cardsWrap.append(buildCheckCard(res, resIdx, {detail: false}));
    }
    this.setupRight.append(cardsWrap);
    if (setupTotalPages > 1) {
      this.setupRight.append(this._buildTouchPager(this.setupListPage, setupTotalPages, p => {
        this.setupListPage = p;
        this.renderSetupRight();
      }, {totalItems: filteredChecks.length}));
    }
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
    if (!this._can('recipe.edit')) { this._toast('需要工艺工程师权限编辑限值', 'error'); return; }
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
    if (!this.nativeAvailable) {
      this._toast('浏览器预览无法提交真实配方审批，请在原生终端使用个人账号', 'error');
      return false;
    }
    if (!this._can('recipe.submit')) {
      this._toast('需要工艺工程师提交权限', 'error');
      return false;
    }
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
        const recipeId = this.bundle.manifest.bundleId;
        const revision = this.nativeStatus?.recipes?.recipes?.[recipeId]?.revision || 0;
        await nativeFactoryBridge.submitChange({recipeId, revision, bundle: this.bundle, snapshot: structuredClone(this.draftConfig), replaySummary: {gate, matrix: replay.matrix, measurementLintPassed: true, source: 'client-untrusted'}});
        await this._syncNativeStatus();
        this._toast('已提交待审核，生产参数保持不变。请质量账号在设置中审核。', 'ok');
        this.render();
        return true;
      } catch (err) {
        this._toast(String(err?.message || err), 'error');
        if (String(err).includes('权限不足')) this._openAuthModal();
        return false;
      }
    }
    return false;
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
    const distinctCats = [...new Set(this.replayPool.map(s => s.recordedCategory).filter(Boolean))];
    if (distinctCats.length > 1) {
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
        nav.append(b);
      }
    }

    const acts = el('div', 'fh-foot-actions');
    const flowToggleBtn = el('button', 'fh-foot-btn fh-flow-toggle-btn', this.setupFlowOpen ? '收起判定流' : '查看判定流');
    flowToggleBtn.type = 'button';
    flowToggleBtn.setAttribute('aria-pressed', String(this.setupFlowOpen));
    flowToggleBtn.onclick = () => {
      this.setupFlowOpen = !this.setupFlowOpen;
      this.renderSetupFlowBar();
      this.renderSetupFooter();
    };
    acts.append(flowToggleBtn);
    if (this.nativeAvailable) {
      const runRustBtn = el('button', 'fh-foot-btn', '原生实算');
      runRustBtn.type = 'button';
      runRustBtn.onclick = () => this._runNativeInspect(this.currentSample(), {productionTrigger: false, config: this.draftConfig});
      acts.append(runRustBtn);
    }
    const replayBtn = el('button', 'fh-foot-btn', '回测 & SPC');
    const resetBtn = el('button', 'fh-foot-btn', '恢复出厂');
    resetBtn.disabled = !this._can('recipe.edit');
    const pending = this.nativeStatus?.recipes?.changes?.some(c => c.recipeId === this.bundle.manifest.bundleId && c.status === 'pending');
    const applyLabel = pending
      ? '待质量审核 · 生产值保持'
      : this.previewMode && !this._can('recipe.submit')
        ? (dirty ? '预览试算中（登录工艺账号可提交）' : '预览模式 · 已同步')
        : !dirty ? '当前已同步' : gate.passed ? '提交配方审批' : '门禁拦截 · 查看回测';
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
    applyBtn.disabled = !dirty || pending || !this._can('recipe.submit');
    applyBtn.onclick = () => this._commitDraftConfig({forceOverride: false});
    acts.append(replayBtn, resetBtn, applyBtn);
    this.setupFooter.append(nav, acts);
  }

  // ── Screen 3: Replay Release Gate + Scientific SPC + NG Review Wall (Unified Fixed-Viewport ISA-101 Light Surface) ──
  renderReplay() {
    this.paneReplay.replaceChildren();
    this.paneReplay.classList.add('fh-light-surface');
    const wrap = el('div', 'fh-paged-doc fh-replay-doc');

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

  _replayClassOf(ev) {
    if (!ev || ev.outcome === 'FAULT') return {id: 'FAULT', label: '故障', quality: 'fault'};
    if (ev.classification?.mode === 'classification' && ev.category?.id) {
      const raw = String(ev.category.label || ev.category.id).split(/[（(／]/u)[0].trim();
      const short = raw.length > 5 ? `${raw.slice(0, 4)}…` : raw;
      return {
        id: ev.category.id,
        label: short || ev.category.id,
        fullLabel: ev.category.label || ev.category.id,
        quality: ev.category.quality || (ev.outcome === 'OK' ? 'good' : 'bad'),
      };
    }
    return ev.outcome === 'OK'
      ? {id: 'OK', label: '合格', fullLabel: '合格 OK', quality: 'good'}
      : {id: 'NG', label: '不良', fullLabel: '不良 NG', quality: 'bad'};
  }

  _buildReplayConfusionMatrix(allRows) {
    const classMap = new Map();
    const declared = this.bundle?.contracts?.classification?.categories || [];
    for (const cat of declared) {
      if (!cat?.id) continue;
      const raw = String(cat.label || cat.id).split(/[（(／]/u)[0].trim();
      const short = raw.length > 5 ? `${raw.slice(0, 4)}…` : raw;
      classMap.set(cat.id, {
        id: cat.id,
        label: short || cat.id,
        fullLabel: cat.label || cat.id,
        quality: cat.quality || 'bad',
      });
    }
    for (const r of allRows) {
      if (!classMap.has(r.beforeClass.id)) classMap.set(r.beforeClass.id, r.beforeClass);
      if (!classMap.has(r.afterClass.id)) classMap.set(r.afterClass.id, r.afterClass);
    }
    if (!classMap.size) {
      classMap.set('OK', {id: 'OK', label: '合格', fullLabel: '合格 OK', quality: 'good'});
      classMap.set('NG', {id: 'NG', label: '不良', fullLabel: '不良 NG', quality: 'bad'});
    }
    // Sort: good first, then bad, undetermined, fault
    const rank = q => (q === 'good' ? 0 : q === 'bad' ? 1 : q === 'undetermined' ? 2 : 3);
    const classes = [...classMap.values()].sort((a, b) => rank(a.quality) - rank(b.quality));
    const idxById = new Map(classes.map((c, i) => [c.id, i]));
    const n = classes.length;
    const grid = Array.from({length: n}, () => new Array(n).fill(0));
    for (const r of allRows) {
      const ri = idxById.get(r.beforeClass.id);
      const ci = idxById.get(r.afterClass.id);
      if (ri != null && ci != null) grid[ri][ci] += 1;
    }
    return {classes, grid};
  }

  _renderConfusionMatrixTable(matrix, {compact = false, onPickCell = null} = {}) {
    const {classes, grid} = matrix;
    const n = classes.length;
    const dense = compact && n > 5;
    const tbl = el('div', `fh-cm-grid${dense ? ' is-dense' : ''}${!compact ? ' is-full' : ''}`);
    tbl.style.gridTemplateColumns = `minmax(${dense ? '44px' : '58px'}, auto) repeat(${n}, minmax(0, 1fr))`;

    // Corner cell: 行=现行 / 列=新判
    tbl.append(el('div', 'fh-cm-corner', '原 \\ 新'));

    // Column headers (New verdict)
    classes.forEach((cls, ci) => {
      const th = el('div', 'fh-cm-col-hdr', dense ? `C${ci + 1}` : cls.label);
      th.title = `新判定：${cls.fullLabel || cls.label}`;
      tbl.append(th);
    });

    // Rows (Baseline verdict)
    classes.forEach((rCls, ri) => {
      const rh = el('div', 'fh-cm-row-hdr', dense ? `C${ri + 1}` : rCls.label);
      rh.title = `现行判定：${rCls.fullLabel || rCls.label}`;
      tbl.append(rh);

      classes.forEach((cCls, ci) => {
        const count = grid[ri][ci];
        const isDiag = ri === ci;
        const isEscape = !isDiag && rCls.quality !== 'good' && cCls.quality === 'good';
        const isFalseRej = !isDiag && rCls.quality === 'good' && cCls.quality !== 'good';
        const isToFault = !isDiag && cCls.quality === 'fault';
        const isShift = !isDiag && !isEscape && !isFalseRej && !isToFault;
        const isSelected = Boolean(this.replayMatrixCell && this.replayMatrixCell.fromId === rCls.id && this.replayMatrixCell.toId === cCls.id);
        let tone = 'zero';
        if (count > 0) {
          if (isDiag) tone = 'diag';
          else if (isEscape || isToFault) tone = 'escape';
          else if (isFalseRej) tone = 'false-rej';
          else if (isShift) tone = 'shift';
        }
        const cell = el('button', `fh-cm-cell is-${tone}${isSelected ? ' is-selected' : ''}`, String(count));
        cell.type = 'button';
        cell.disabled = count === 0;
        cell.dataset.fromClass = rCls.id;
        cell.dataset.toClass = cCls.id;
        cell.title = `${rCls.fullLabel || rCls.label} → ${cCls.fullLabel || cCls.label}：${count} 件`;
        if (count > 0 && onPickCell) {
          cell.onclick = () => onPickCell(rCls, cCls);
        }
        tbl.append(cell);
      });
    });

    return tbl;
  }

  _openFullMatrixModal(matrix) {
    const dlg = el('div', 'fh-modal-backdrop fh-cm-modal-backdrop');
    const card = el('div', 'fh-modal-card fh-cm-modal fh-light-surface');
    const head = el('div', 'fh-pareto-modal-head');
    const titleBox = el('div', 'fh-panel-title-wrap');
    titleBox.append(
      el('h3', '', `分类迁移混淆矩阵（${matrix.classes.length} × ${matrix.classes.length}）`),
      el('span', 'fh-muted', '行 = 现行判定，列 = 新判定；对角线为保持不变，点击任意非零格筛选对应样本'),
    );
    const closeBtn = el('button', 'fh-foot-btn', '关闭');
    closeBtn.type = 'button';
    closeBtn.onclick = () => dlg.remove();
    head.append(titleBox, closeBtn);
    card.append(head);

    const legend = el('div', 'fh-cm-legend');
    for (const [cls, txt] of [
      ['diag', '对角线：保持不变'],
      ['escape', '红：漏检 / 新增故障'],
      ['false-rej', '琥珀：新增误剔'],
      ['shift', '蓝：异类迁移'],
    ]) {
      const item = el('span', 'fh-cm-leg-item');
      item.append(el('span', `fh-cm-leg-dot is-${cls}`), el('span', '', txt));
      legend.append(item);
    }
    card.append(legend);

    card.append(this._renderConfusionMatrixTable(matrix, {
      compact: false,
      onPickCell: (rCls, cCls) => {
        this.replayMatrixCell = {fromId: rCls.id, toId: cCls.id, fromLabel: rCls.label, toLabel: cCls.label};
        this.replayListPage = 0;
        dlg.remove();
        this.renderReplay();
      },
    }));

    dlg.append(card);
    this.shell.append(dlg);
  }

  _renderReleaseGateSubView(wrap) {
    const replay = runWhatIfReplay(this.bundle, this.replayPool, this.committedConfig, this.draftConfig);
    const gate = evaluateReleaseGate(replay, this.releaseGatePolicy);
    const dirty = this._hasUnappliedChanges();

    const allRows = this.replayPool.map((s, idx) => {
      const b = this._evaluate(s, this.committedConfig);
      const a = this._evaluate(s, this.draftConfig);
      const beforeClass = this._replayClassOf(b);
      const afterClass = this._replayClassOf(a);
      const changed = beforeClass.id !== afterClass.id || b.outcome !== a.outcome;
      return {sample: s, idx, before: b, after: a, beforeClass, afterClass, changed};
    });
    const cm = this._buildReplayConfusionMatrix(allRows);

    const body = el('div', 'fh-gate-shell');

    // Top Single-Row Release Gate Verdict Strip
    const gateBanner = el('div', `fh-gate-banner fh-gate-top-strip is-${gate.passed ? 'ok' : 'ng'}`);
    const bannerLeft = el('div', 'fh-gate-banner-left');
    bannerLeft.append(
      el('span', `fh-spc-alert-tag is-${gate.passed ? 'ok' : 'ng'}`, gate.passed ? '门禁通过' : '门禁拦截'),
      el('strong', 'fh-gate-summary-txt', gate.summary),
    );
    gateBanner.append(bannerLeft);
    if (dirty) {
      const act = el('button', `fh-foot-btn${gate.passed ? ' is-primary' : ' is-danger'}`, gate.passed ? '提交审批' : '提交质量例外审核');
      act.type = 'button';
      act.disabled = !this._can('recipe.submit');
      act.onclick = () => this._commitDraftConfig({forceOverride: !gate.passed});
      gateBanner.append(act);
    }
    body.append(gateBanner);

    // Main 2-Column Fixed-Viewport Body: Left N×N Confusion Matrix + Gate Policy | Right Paginated Sample Table
    const split = el('div', 'fh-gate-split');

    // LEFT COLUMN: N×N Confusion Matrix + Editable Gate Thresholds + MES/Fieldpack Export
    const leftCol = el('aside', 'fh-gate-left');

    const matBox = el('div', 'fh-spc-side-box fh-cm-box');
    const matHead = el('div', 'fh-cm-box-head');
    matHead.append(el('span', 'fh-cm-box-title', `结果混淆矩阵（${cm.classes.length}×${cm.classes.length} · ${this.replayPool.length} 帧）`));
    const expandMatBtn = el('button', 'fh-cm-expand-btn', '放大 ⤢');
    expandMatBtn.type = 'button';
    expandMatBtn.onclick = () => this._openFullMatrixModal(cm);
    matHead.append(expandMatBtn);
    matBox.append(matHead);

    matBox.append(this._renderConfusionMatrixTable(cm, {
      compact: true,
      onPickCell: (rCls, cCls) => {
        const same = this.replayMatrixCell && this.replayMatrixCell.fromId === rCls.id && this.replayMatrixCell.toId === cCls.id;
        this.replayMatrixCell = same ? null : {fromId: rCls.id, toId: cCls.id, fromLabel: rCls.label, toLabel: cCls.label};
        this.replayListPage = 0;
        this.renderReplay();
      },
    }));
    const matFoot = el('div', 'fh-cm-foot-note', `变动 ${replay.diffs.length} 件 · 漏检 ${replay.matrix.ngToOk} · 误剔 ${replay.matrix.okToNg}（点格子筛选样本）`);
    matBox.append(matFoot);
    leftCol.append(matBox);

    const polBox = el('div', 'fh-spc-side-box');
    polBox.append(el('div', 'fh-spc-box-title', '发布门禁阈值（点击修改）'));
    const polList = el('div', 'fh-spc-pol-list');
    for (const [key, label] of [
      ['maxNgToOk', '允许漏检 (NG→OK)'],
      ['maxOkToNg', '允许误剔 (OK→NG)'],
      ['maxCategoryChanges', '允许分类变动'],
      ['maxToFault', '允许新增 FAULT'],
    ]) {
      const row = el('button', 'fh-spc-pol-row');
      row.type = 'button';
      row.append(
        el('span', 'fh-spc-pol-k', label),
        el('strong', 'fh-spc-pol-v', `≤ ${this.releaseGatePolicy[key]} 件  ›`),
      );
      row.onclick = () => this.keypad.open({
        mode: 'number',
        allowNegative: false,
        allowDecimal: false,
        title: label,
        subtitle: '超过该数量将在提交审批时触发发布门禁拦截',
        value: this.releaseGatePolicy[key],
        min: 0,
        max: 50,
        unit: '件',
        presets: [{label: '严格 0 件', value: 0}, {label: '1 件', value: 1}, {label: '3 件', value: 3}],
        onCommit: v => { this.releaseGatePolicy[key] = Math.round(v); this.renderReplay(); },
      });
      polList.append(row);
    }
    polBox.append(polList);
    leftCol.append(polBox);

    const expBox = el('div', 'fh-spc-side-box fh-gate-export-box');
    expBox.append(el('div', 'fh-spc-box-title', '数据回流与 MES 协议'));
    const expRow = el('div', 'fh-gate-export-row');
    const exportFieldBtn = el('button', 'fh-gate-exp-btn is-primary', '导出回流包');
    const exportMesBtn = el('button', 'fh-gate-exp-btn', '导出 MES JSON');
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
    expRow.append(exportFieldBtn, exportMesBtn);
    expBox.append(expRow);
    leftCol.append(expBox);

    // RIGHT COLUMN: Filterable, Multi-View (列表 / 大图 / 超大图), Paginated Sample Comparison Panel
    const rightCol = el('section', 'fh-gate-table-panel');
    const changedCount = allRows.filter(r => r.changed).length;
    const ngCount = allRows.filter(r => r.after.outcome !== 'OK').length;
    const filteredRows = allRows.filter(r => {
      if (this.replayMatrixCell) {
        return r.beforeClass.id === this.replayMatrixCell.fromId && r.afterClass.id === this.replayMatrixCell.toId;
      }
      if (this.replayGateFilter === 'changed') return r.changed;
      if (this.replayGateFilter === 'ng') return r.after.outcome !== 'OK';
      return true;
    });

    const tblHeadBar = el('div', 'fh-gate-tbl-headbar');
    const tblLeft = el('div', 'fh-gate-tbl-title-wrap');
    tblLeft.append(el('h3', 'fh-spc-head-title', `回测样本明细（${filteredRows.length} / ${allRows.length} 件）`));
    if (this.replayMatrixCell) {
      const clearCellBtn = el('button', 'fh-cm-active-chip', `矩阵筛选：${this.replayMatrixCell.fromLabel} → ${this.replayMatrixCell.toLabel}  ✕`);
      clearCellBtn.type = 'button';
      clearCellBtn.onclick = () => {
        this.replayMatrixCell = null;
        this.replayListPage = 0;
        this.renderReplay();
      };
      tblLeft.append(clearCellBtn);
    }
    tblHeadBar.append(tblLeft);

    const tblRightCtrls = el('div', 'fh-gate-tbl-ctrls');
    const viewSeg = el('div', 'fh-spc-seg-group');
    for (const [vid, vlbl] of [
      ['list', '列表'],
      ['grid', '大图'],
      ['single', '超大图'],
    ]) {
      const vb = el('button', 'fh-spc-seg-btn', vlbl);
      vb.type = 'button';
      vb.dataset.viewMode = vid;
      vb.setAttribute('aria-pressed', String(this.replayViewMode === vid));
      vb.onclick = () => {
        if (this.replayViewMode === vid) return;
        this.replayViewMode = vid;
        this.replayListPage = 0;
        this.renderReplay();
      };
      viewSeg.append(vb);
    }
    tblRightCtrls.append(viewSeg);

    if (this.replayViewMode === 'grid') {
      const sizeBtn = el('button', 'fh-gate-size-btn', `每页 ${this.replayGridPageSize} 颗 ⚙`);
      sizeBtn.type = 'button';
      sizeBtn.title = '设置大图模式每页显示数量';
      sizeBtn.onclick = () => this.keypad.open({
        mode: 'number',
        allowNegative: false,
        allowDecimal: false,
        title: '大图模式每页显示颗数',
        subtitle: '推荐 4 / 6 / 8 / 9 / 12 颗，默认 6 颗（按比例自适应铺满屏幕，不裁图）',
        value: this.replayGridPageSize,
        min: 2,
        max: 16,
        unit: '颗/页',
        presets: [
          {label: '4 颗 (2×2)', value: 4},
          {label: '6 颗 (3×2)', value: 6},
          {label: '8 颗 (4×2)', value: 8},
          {label: '9 颗 (3×3)', value: 9},
          {label: '12 颗 (4×3)', value: 12},
        ],
        onCommit: v => {
          this.replayGridPageSize = Math.max(2, Math.min(16, Math.round(v)));
          this.replayListPage = 0;
          this.renderReplay();
        },
      });
      tblRightCtrls.append(sizeBtn);
    }

    const filterSeg = el('div', 'fh-spc-seg-group');
    for (const [fid, flbl] of [
      ['all', `全部 (${allRows.length})`],
      ['changed', `变动 (${changedCount})`],
      ['ng', `异常 (${ngCount})`],
    ]) {
      const fb = el('button', 'fh-spc-seg-btn', flbl);
      fb.type = 'button';
      fb.setAttribute('aria-pressed', String(!this.replayMatrixCell && this.replayGateFilter === fid));
      fb.onclick = () => {
        this.replayMatrixCell = null;
        this.replayGateFilter = fid;
        this.replayListPage = 0;
        this.renderReplay();
      };
      filterSeg.append(fb);
    }
    tblRightCtrls.append(filterSeg);
    tblHeadBar.append(tblRightCtrls);
    rightCol.append(tblHeadBar);

    const replayPageSize = this.replayViewMode === 'single'
      ? 1
      : this.replayViewMode === 'grid'
        ? Math.max(2, Math.min(16, Math.round(this.replayGridPageSize || 6)))
        : 7;
    const replayTotalPages = Math.max(1, Math.ceil(filteredRows.length / replayPageSize));
    if (this.replayListPage >= replayTotalPages) this.replayListPage = replayTotalPages - 1;
    const pageSlice = filteredRows.slice(this.replayListPage * replayPageSize, (this.replayListPage + 1) * replayPageSize);

    const openSample = idx => {
      this.sampleIdx = idx;
      this.activeTab = 'setup';
      this.render();
    };

    if (!pageSlice.length) {
      const emptyWrap = el('div', 'fh-ngwall-empty');
      emptyWrap.append(el('div', 'fh-status-line', '当前筛选条件下无样本'));
      rightCol.append(emptyWrap);
    } else if (this.replayViewMode === 'single') {
      // ── XL Single-Image Mode (1 sample/page, maximum proportional image) ──
      const {sample: s, idx, before: b, after: a, changed} = pageSlice[0];
      const bLbl = b.classification?.mode === 'classification' ? b.category?.id : b.outcome;
      const aLbl = a.classification?.mode === 'classification' ? a.category?.id : a.outcome;
      const xlCard = el('article', `fh-gate-xl-card${changed ? ' is-changed' : ''}`);
      const xlTop = el('div', 'fh-gate-xl-bar');
      const xlMeta = el('div', 'fh-gate-xl-meta');
      xlMeta.append(
        el('strong', 'fh-gate-xl-name', s.name),
        el('span', `fh-gate-pill is-${b.outcome.toLowerCase()}`, `原: ${bLbl}`),
        el('span', 'fh-gate-arrow', '→'),
        el('span', `fh-gate-pill is-${a.outcome.toLowerCase()}`, `新: ${aLbl}`),
        el('span', 'fh-gate-reason', a.faultCode || (a.ngReasons?.[0]?.text || '合格')),
      );
      const jumpBtn = el('button', 'fh-gate-exp-btn is-primary', '进入模板配置 ›');
      jumpBtn.type = 'button';
      jumpBtn.onclick = () => openSample(idx);
      xlTop.append(xlMeta, jumpBtn);

      const xlStage = el('div', 'fh-gate-xl-stage');
      if (s.imageUrl) {
        const img = el('img', 'fh-ng-thumb-img');
        img.src = s.imageUrl;
        img.alt = s.name;
        xlStage.append(img);
      } else {
        xlStage.append(el('span', 'fh-muted', '无预览图'));
      }
      xlStage.onclick = () => openSample(idx);
      xlCard.append(xlTop, xlStage);
      rightCol.append(xlCard);
    } else if (this.replayViewMode === 'grid') {
      // ── Large Grid Mode (default 6/page, configurable, proportional contain scaling) ──
      const grid = el('div', 'fh-gate-photo-grid');
      const presetLayout = {2: [2, 1], 3: [3, 1], 4: [2, 2], 5: [3, 2], 6: [3, 2], 8: [4, 2], 9: [3, 3], 12: [4, 3]};
      const [cols, rows] = presetLayout[replayPageSize] || [
        Math.max(2, Math.ceil(Math.sqrt(replayPageSize * 1.4))),
        Math.max(1, Math.ceil(replayPageSize / Math.max(2, Math.ceil(Math.sqrt(replayPageSize * 1.4))))),
      ];
      grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      grid.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;

      for (const {sample: s, idx, before: b, after: a, changed} of pageSlice) {
        const bLbl = b.classification?.mode === 'classification' ? b.category?.id : b.outcome;
        const aLbl = a.classification?.mode === 'classification' ? a.category?.id : a.outcome;
        const card = el('button', `fh-gate-photo-card${changed ? ' is-changed' : ''}`);
        card.type = 'button';
        const thumb = el('div', 'fh-gate-photo-thumb');
        if (s.imageUrl) {
          const img = el('img', 'fh-ng-thumb-img');
          img.src = s.imageUrl;
          img.alt = s.name;
          thumb.append(img);
        } else {
          thumb.append(el('span', 'fh-muted', '无预览图'));
        }
        thumb.append(el('span', `fh-gate-photo-badge is-${a.outcome.toLowerCase()}`, changed ? `${bLbl}→${aLbl}` : aLbl));
        const foot = el('div', 'fh-gate-photo-foot');
        foot.append(
          el('strong', 'fh-gate-photo-name', s.name),
          el('span', 'fh-gate-photo-sub', a.faultCode || (a.ngReasons?.[0]?.text || '合格')),
        );
        card.append(thumb, foot);
        card.onclick = () => openSample(idx);
        grid.append(card);
      }
      rightCol.append(grid);
    } else {
      // ── Classic Crisp Industrial Table Mode (7 rows/page) ──
      const colHdr = el('div', 'fh-gate-row is-head');
      for (const h of ['样本名称', '现行判定', '', '新判定', '原因 / 状态说明']) {
        colHdr.append(el('span', '', h));
      }
      const tbl = el('div', 'fh-gate-table');
      tbl.append(colHdr);
      for (const {sample: s, idx, before: b, after: a, changed} of pageSlice) {
        const row = el('button', `fh-gate-row fh-replay-row${changed ? ' is-changed' : ''}`);
        row.type = 'button';
        const bLbl = b.classification?.mode === 'classification' ? b.category?.id : b.outcome;
        const aLbl = a.classification?.mode === 'classification' ? a.category?.id : a.outcome;
        row.append(
          el('strong', 'fh-gate-name', s.name),
          el('span', `fh-gate-pill is-${b.outcome.toLowerCase()}`, bLbl),
          el('span', 'fh-gate-arrow', '→'),
          el('span', `fh-gate-pill is-${a.outcome.toLowerCase()}`, aLbl),
          el('span', 'fh-gate-reason', a.faultCode || (a.ngReasons?.[0]?.text || '合格')),
        );
        row.onclick = () => openSample(idx);
        tbl.append(row);
      }
      rightCol.append(tbl);
    }

    const pager = this._buildTouchPager(
      this.replayListPage,
      replayTotalPages,
      p => { this.replayListPage = p; this.renderReplay(); },
      {totalItems: filteredRows.length},
    );
    rightCol.append(pager);

    split.append(leftCol, rightCol);
    body.append(split);
    wrap.append(body);
  }

  _renderSpcSubView(wrap) {
    const checks = (this.bundle.contracts.output.checks || []).filter(c => c.kind !== 'gate');
    if (!this.spcCheckId || !checks.some(c => c.id === this.spcCheckId)) {
      this.spcCheckId = checks[0]?.id || null;
    }
    const activeConfig = this.spcLimitMode === 'baseline' ? this.committedConfig : this.draftConfig;

    // Precompute SPC summary per check once so the left directory shows live Cpk & Grade
    const evaluatedSamples = this.replayPool.map(s => this._evaluate(s, activeConfig));
    const spcByCheck = new Map();
    for (const chk of checks) {
      const series = [];
      const groupMap = new Map();
      let effTol = {specEnabled: chk.specEnabled, lsl: chk.lsl, usl: chk.usl};
      for (const ev of evaluatedSamples) {
        const res = ev.checkResults.find(r => r.checkId === chk.id);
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
      spcByCheck.set(chk.id, {check: chk, series, groups, effTol, lsl, usl, spc});
    }

    const activeData = spcByCheck.get(this.spcCheckId) || spcByCheck.get(checks[0]?.id) || null;
    if (!activeData) {
      wrap.append(el('div', 'fh-status-line', '当前配方暂无数值量测检测项'));
      return;
    }
    const {check: activeCheck, series, groups, effTol, lsl, usl, spc} = activeData;

    const gradeTone = g => (g === 'A+' || g === 'A' ? 'ok' : g === 'B' ? 'warn' : g === 'C' ? 'ng' : 'monitor');
    const gradeLabel = g => (g === 'MONITOR' ? '监控' : g);

    // ── Fixed-Viewport Master-Detail Industrial SPC Console (Zero Mouse Scroll) ──
    const split = el('div', 'fh-spc-master-detail');

    // LEFT RAIL: Paginated Check Directory (5 checks/page, live Cpk + Grade)
    const leftRail = el('aside', 'fh-spc-rail');
    const railHead = el('div', 'fh-spc-rail-head');
    railHead.append(
      el('span', 'fh-fault-rail-title', '检测项目录'),
      el('span', 'fh-spc-rail-count', `${checks.length} 项 · ${this.replayPool.length} 帧`),
    );
    leftRail.append(railHead);

    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(checks.length / pageSize));
    if (this.spcCheckPage >= totalPages) this.spcCheckPage = totalPages - 1;
    const pageChecks = checks.slice(this.spcCheckPage * pageSize, (this.spcCheckPage + 1) * pageSize);

    const dirList = el('div', 'fh-spc-dir-list');
    for (const c of pageChecks) {
      const info = spcByCheck.get(c.id);
      const isSel = c.id === activeCheck.id;
      const g = info.spc.grade;
      const tone = gradeTone(g);
      const item = el('button', `fh-spc-dir-item is-${tone}${isSel ? ' is-selected' : ''}`);
      item.type = 'button';
      item.dataset.checkId = c.id;
      const topLine = el('div', 'fh-spc-dir-top');
      topLine.append(
        el('strong', 'fh-spc-dir-title', c.title),
        el('span', `fh-spc-grade-tag is-${tone}`, gradeLabel(g)),
      );
      const cpkStr = isNum(info.spc.cpk) ? `Cpk ${info.spc.cpk}` : (info.spc.specType === 'none' ? '仅监控' : `超限 ${info.spc.oosCount}`);
      const subLine = el('div', 'fh-spc-dir-sub', `${cpkStr}  ·  σ ${info.spc.stdWithin ?? '—'}`);
      item.append(topLine, subLine);
      item.onclick = () => {
        this.spcCheckId = c.id;
        this.spcAlertIdx = 0;
        this.renderReplay();
      };
      dirList.append(item);
    }
    leftRail.append(dirList);

    const railPager = el('div', 'fh-fault-pager');
    const prevBtn = el('button', 'fh-page-btn fh-fault-pg-btn', '‹ 上一页');
    const nextBtn = el('button', 'fh-page-btn fh-fault-pg-btn', '下一页 ›');
    prevBtn.type = nextBtn.type = 'button';
    prevBtn.disabled = this.spcCheckPage <= 0;
    nextBtn.disabled = this.spcCheckPage >= totalPages - 1;
    prevBtn.onclick = () => {
      this.spcCheckPage = Math.max(0, this.spcCheckPage - 1);
      this.spcCheckId = checks[this.spcCheckPage * pageSize]?.id || this.spcCheckId;
      this.spcAlertIdx = 0;
      this.renderReplay();
    };
    nextBtn.onclick = () => {
      this.spcCheckPage = Math.min(totalPages - 1, this.spcCheckPage + 1);
      this.spcCheckId = checks[this.spcCheckPage * pageSize]?.id || this.spcCheckId;
      this.spcAlertIdx = 0;
      this.renderReplay();
    };
    railPager.append(prevBtn, el('span', 'fh-page-info', `${this.spcCheckPage + 1} / ${totalPages}`), nextBtn);
    leftRail.append(railPager);

    // RIGHT WORKSPACE: Fixed 1-Screen Instrument Console
    const workspace = el('section', 'fh-spc-workspace');

    // Top Instrument Header Bar (Title + Spec + Segmented Mode & Limit Controls)
    const headerBar = el('div', 'fh-spc-header-bar');
    const headLeft = el('div', 'fh-spc-head-left');
    const gTone = gradeTone(spc.grade);
    headLeft.append(
      el('span', `fh-spc-grade-pill is-${gTone}`, `评级 ${gradeLabel(spc.grade)}`),
      el('h3', 'fh-spc-head-title', activeCheck.title),
      el('span', 'fh-spc-head-spec', `规格 ${formatLimitSpec(effTol, activeCheck.unit)}`),
    );

    const headRight = el('div', 'fh-spc-head-controls');
    const chartSeg = el('div', 'fh-spc-seg-group');
    for (const [cid, label] of [['control', 'I-MR 控制图'], ['histogram', '直方图'], ['boxplot', '箱线图']]) {
      const b = el('button', 'fh-spc-seg-btn', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.spcChartType === cid));
      b.onclick = () => { this.spcChartType = cid; this.renderReplay(); };
      chartSeg.append(b);
    }
    const limSeg = el('div', 'fh-spc-seg-group');
    for (const [lid, label] of [['draft', '草稿公差'], ['baseline', '现行公差']]) {
      const b = el('button', 'fh-spc-seg-btn', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.spcLimitMode === lid));
      b.onclick = () => { this.spcLimitMode = lid; this.renderReplay(); };
      limSeg.append(b);
    }
    headRight.append(chartSeg, limSeg);
    headerBar.append(headLeft, headRight);
    workspace.append(headerBar);

    // Main 2-Column Instrument Body: Left Chart + Alert Strip | Right Readout + Thresholds
    const bodyGrid = el('div', 'fh-spc-body-grid');

    // Left: Chart Panel + 1-Line Control Status Strip
    const chartCol = el('div', 'fh-spc-chart-col');
    const chartBox = el('div', 'fh-spc-chart-panel');
    const svgHost = el('div', 'fh-spc-svg-host');
    svgHost.innerHTML = buildSpcChartSvg(this.spcChartType, series, spc, {lsl, usl, unit: activeCheck.unit, groups, theme: 'light'});
    chartBox.append(svgHost);
    chartCol.append(chartBox);

    // Compact 1-Line Alert / Control Status Bar (paginated if >1 alert, zero vertical stacking!)
    const alerts = spc.policyAlerts || [];
    const alertBar = el('div', `fh-spc-alert-bar is-${!alerts.length ? 'ok' : alerts.some(a => a.severity === 'STOP') ? 'ng' : 'warn'}`);
    if (!alerts.length) {
      alertBar.append(
        el('span', 'fh-spc-alert-tag is-ok', '受控'),
        el('span', 'fh-spc-alert-text', '过程受控：未触发 Nelson 趋势漂移或过程能力下限告警'),
      );
    } else {
      if (this.spcAlertIdx >= alerts.length) this.spcAlertIdx = 0;
      const curA = alerts[this.spcAlertIdx];
      alertBar.append(
        el('span', `fh-spc-alert-tag is-${curA.severity === 'STOP' ? 'ng' : 'warn'}`, curA.code),
        el('span', 'fh-spc-alert-text', curA.text),
      );
      if (alerts.length > 1) {
        const switchBtn = el('button', 'fh-spc-alert-next', `${this.spcAlertIdx + 1}/${alerts.length} 下一条 ›`);
        switchBtn.type = 'button';
        switchBtn.onclick = () => {
          this.spcAlertIdx = (this.spcAlertIdx + 1) % alerts.length;
          this.renderReplay();
        };
        alertBar.append(switchBtn);
      }
    }
    chartCol.append(alertBar);

    // Right: Fixed 310px Instrument Column (2x3 Capability Readouts + 3-Row Policy Thresholds)
    const sideCol = el('div', 'fh-spc-side-col');

    const kpiBox = el('div', 'fh-spc-side-box');
    kpiBox.append(el('div', 'fh-spc-box-title', '过程能力读数'));
    const u = activeCheck.unit ? ` ${activeCheck.unit}` : '';
    const spcGrid = el('div', 'fh-spc-kpi-2x3');
    for (const [label, val, tone] of [
      ['短期能力 Cpk', isNum(spc.cpk) ? String(spc.cpk) : '—', isNum(spc.cpk) ? (spc.cpk >= 1.33 ? 'ok' : spc.cpk >= 1.0 ? 'warn' : 'ng') : 'neutral'],
      ['长期绩效 Ppk', isNum(spc.ppk) ? String(spc.ppk) : '—', isNum(spc.ppk) ? (spc.ppk >= 1.33 ? 'ok' : spc.ppk >= 1.0 ? 'warn' : 'ng') : 'neutral'],
      ['超限率 / PPM', `${spc.oosPct}% / ${spc.estPpm ?? '—'}`, spc.oosCount ? 'ng' : 'ok'],
      ['准确度 Ca / Cp', spc.specType === 'two-sided' ? `${spc.ca ?? '—'} / ${spc.cp ?? '—'}` : '单边规格', 'neutral'],
      ['均值 / 中位', isNum(spc.mean) ? `${spc.mean} / ${spc.median}${u}` : '—', 'neutral'],
      ['短期 σ / 总 σ', isNum(spc.stdWithin) ? `${spc.stdWithin} / ${spc.stdOverall}` : '—', 'neutral'],
    ]) {
      const cell = el('div', `fh-spc-metric is-${tone}`);
      cell.append(el('span', 'fh-spc-metric-lbl', label), el('strong', 'fh-spc-metric-val', val));
      spcGrid.append(cell);
    }
    kpiBox.append(spcGrid);
    sideCol.append(kpiBox);

    const polBox = el('div', 'fh-spc-side-box');
    polBox.append(el('div', 'fh-spc-box-title', '预警门限（点击修改）'));
    const polList = el('div', 'fh-spc-pol-list');
    for (const [k, lbl, unit, dec] of [
      ['minCpk', 'Cpk 预警下限', '', true],
      ['maxCa', '|Ca| 偏移上限', '', true],
      ['maxOosCount', '超限次数门限', '次', false],
    ]) {
      const row = el('button', 'fh-spc-pol-row');
      row.type = 'button';
      row.append(
        el('span', 'fh-spc-pol-k', lbl),
        el('strong', 'fh-spc-pol-v', `${this.spcAlertPolicy[k]}${unit ? ` ${unit}` : ''}  ›`),
      );
      row.onclick = () => this.keypad.open({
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
      polList.append(row);
    }
    polBox.append(polList);
    sideCol.append(polBox);

    bodyGrid.append(chartCol, sideCol);
    workspace.append(bodyGrid);

    split.append(leftRail, workspace);
    wrap.append(split);
  }

  _renderNgWallSubView(wrap) {
    const ngItems = [];
    this.replayPool.forEach((s, idx) => {
      const ev = this._evaluate(s, this.committedConfig);
      if (ev.outcome !== 'OK') ngItems.push({sample: s, idx, ev});
    });

    const confirmedCount = ngItems.filter(x => this.humanReviews.get(x.sample.id) === 'CONFIRMED_NG').length;
    const falseRejCount = ngItems.filter(x => this.humanReviews.get(x.sample.id) === 'FALSE_REJECT').length;
    const unreviewedCount = ngItems.length - confirmedCount - falseRejCount;

    const filtered = ngItems.filter(x => {
      const rev = this.humanReviews.get(x.sample.id) || null;
      if (this.ngWallFilter === 'unreviewed') return !rev;
      if (this.ngWallFilter === 'confirmed') return rev === 'CONFIRMED_NG';
      if (this.ngWallFilter === 'false_rej') return rev === 'FALSE_REJECT';
      return true;
    });

    const shell = el('div', 'fh-ngwall-shell');

    // Compact Top Header & QC Queue Filter Bar
    const topBar = el('div', 'fh-spc-header-bar');
    const leftHead = el('div', 'fh-spc-head-left');
    leftHead.append(
      el('h3', 'fh-spc-head-title', 'NG 缩略图复核墙'),
      el('span', 'fh-ngwall-kpi', `异常 ${ngItems.length}`),
      el('span', 'fh-ngwall-kpi is-warn', `待复核 ${unreviewedCount}`),
      el('span', 'fh-ngwall-kpi is-ng', `真不良 ${confirmedCount}`),
      el('span', 'fh-ngwall-kpi is-info', `误剔 ${falseRejCount}`),
    );
    const filterSeg = el('div', 'fh-spc-seg-group');
    for (const [fid, flbl] of [
      ['all', `全部 (${ngItems.length})`],
      ['unreviewed', `待复核 (${unreviewedCount})`],
      ['confirmed', `真不良 (${confirmedCount})`],
      ['false_rej', `误剔 (${falseRejCount})`],
    ]) {
      const fb = el('button', 'fh-spc-seg-btn', flbl);
      fb.type = 'button';
      fb.setAttribute('aria-pressed', String(this.ngWallFilter === fid));
      fb.onclick = () => {
        this.ngWallFilter = fid;
        this.ngWallPage = 0;
        this.renderReplay();
      };
      filterSeg.append(fb);
    }
    topBar.append(leftHead, filterSeg);
    shell.append(topBar);

    if (!filtered.length) {
      const emptyBox = el('div', 'fh-ngwall-empty');
      emptyBox.append(el('div', 'fh-status-line', ngItems.length ? '当前筛选条件下无待复核样本' : '✓ 当前批次无 NG / FAULT 样本'));
      shell.append(emptyBox);
      wrap.append(shell);
      return;
    }

    // Fixed 3x2 Paged Card Grid (6 cards/page, zero vertical scrollbar)
    const pageSize = 6;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    this.ngWallPage = Math.max(0, Math.min(totalPages - 1, this.ngWallPage));
    const pageItems = filtered.slice(this.ngWallPage * pageSize, (this.ngWallPage + 1) * pageSize);

    const grid = el('div', 'fh-ngwall-grid-3x2');
    for (const {sample, idx, ev} of pageItems) {
      const review = this.humanReviews.get(sample.id) || null;
      const defect = this._primaryDefectTag(ev);
      const card = el('article', `fh-ngwall-card${review === 'FALSE_REJECT' ? ' is-false-rej' : review === 'CONFIRMED_NG' ? ' is-confirmed' : ''}`);

      const thumb = el('div', 'fh-ngwall-thumb');
      if (sample.imageUrl) {
        const img = el('img', 'fh-ng-thumb-img');
        img.src = sample.imageUrl;
        img.alt = sample.name;
        thumb.append(img);
      } else {
        thumb.append(el('span', 'fh-muted', '无预览图'));
      }
      thumb.append(el('span', `fh-ng-thumb-tag is-${ev.outcome.toLowerCase()}`, defect ? defect.label : ev.outcome));
      if (review) {
        thumb.append(el('span', `fh-ngwall-stamp is-${review === 'CONFIRMED_NG' ? 'ng' : 'fp'}`, review === 'CONFIRMED_NG' ? '已确认真不良' : '已标误剔'));
      }
      thumb.onclick = () => {
        this.sampleIdx = idx;
        this.activeTab = 'setup';
        this.render();
      };

      const info = el('div', 'fh-ngwall-info');
      info.append(
        el('strong', 'fh-ngwall-name', sample.name),
        el('span', 'fh-ngwall-reason', ev.ngReasons?.[0]?.text || ev.faultCode || '—'),
      );

      const revBar = el('div', 'fh-ngwall-rev-bar');
      const okNgBtn = el('button', `fh-ngwall-rev-btn${review === 'CONFIRMED_NG' ? ' is-active-ng' : ''}`, '✓ 真不良');
      const fpBtn = el('button', `fh-ngwall-rev-btn${review === 'FALSE_REJECT' ? ' is-active-fp' : ''}`, '↺ 误剔');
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
    shell.append(grid);

    const pager = this._buildTouchPager(
      this.ngWallPage,
      totalPages,
      p => { this.ngWallPage = p; this.renderReplay(); },
      {totalItems: filtered.length},
    );
    shell.append(pager);
    wrap.append(shell);
  }

  // ── Screen 4: Scientific MSA Qualification, Disk Guard & Living Manual ─────
  renderManual() {
    this.paneManual.replaceChildren();
    const wrap = el('div', 'fh-paged-doc fh-ops-layout');

    const subNav = el('div', 'fh-sub-tabs');
    const alarmCount = this.bundle.contracts.alarmCatalog?.length || 0;
    for (const [id, label] of [
      ['verify', '精度验机 & 演练'],
      ['ops', '存图与设备 IO'],
      ['hardware', '设备与机构手动'],
      ['alarms', `故障排障手册 (${alarmCount})`],
    ]) {
      const b = el('button', 'fh-sub-tab', label);
      b.type = 'button';
      b.dataset.subtab = id;
      b.setAttribute('aria-selected', String(this.manualSubTab === id));
      b.onclick = () => { this.manualSubTab = id; this.renderManual(); };
      subNav.append(b);
    }
    wrap.append(subNav);

    if (this.manualSubTab === 'verify') {
      const msaSec = el('section', 'fh-card-panel fh-paged-panel');
      const msaHead = el('div', 'fh-panel-head');
      msaHead.append(el('h3', '', 'MSA 科学验机'));
      const msaBtns = el('div', 'fh-doc-actions');
      for (const [mid, lbl] of [['static', '静态重复性'], ['dynamic', '动态复测']]) {
        const b = el('button', 'fh-sim-pill', lbl);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(this.msaMode === mid));
        b.onclick = () => { this.msaMode = mid; this.renderManual(); };
        msaBtns.append(b);
      }
      for (const cyc of [10, 20]) {
        const b = el('button', 'fh-sim-pill', `${cyc} 次`);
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
        this.msaPage = 0;
        this._logAudit('MSA_QUALIFICATION', `执行 ${this.msaMode === 'dynamic' ? '动态' : '静态'} ${this.msaCycles} 次 MSA 验机：${this.msaReport.overallGrade}`);
        this.renderManual();
      };
      msaBtns.append(runMsaBtn);
      if (this.msaReport) {
        const expBtn = el('button', 'fh-foot-btn', '导出 CSV');
        expBtn.type = 'button';
        expBtn.onclick = () => this._exportMsaCsv();
        msaBtns.append(expBtn);
      }
      msaHead.append(msaBtns);
      msaSec.append(msaHead);

      if (!this.msaReport) {
        msaSec.append(el('div', 'fh-status-line', '当前状态：未执行验机'));
      } else {
        const gm = AIAG_META[this.msaReport.overallGrade] || AIAG_META.PASS;
        msaSec.append(el('div', `fh-golden-banner is-${gm.tone}`,
          `MSA 综合结论：${gm.label}  |  ${this.msaReport.mode === 'dynamic' ? '动态复测' : '静态重复性'} × ${this.msaReport.cycles} 次  |  ${this.msaReport.sampleCount} 帧`));

        if (this.msaReport.attributeAgreement) {
          const aa = this.msaReport.attributeAgreement;
          const aaGrid = el('div', 'fh-policy-grid');
          for (const [l, v] of [
            ['属性一致率', `${aa.agreementPct}% (${aa.agreed}/${aa.total})`],
            ['漏检率', `${aa.escapeRatePct}% (${aa.escapeCount} 件)`],
            ['误剔率', `${aa.falseRejectRatePct}% (${aa.falseRejectCount} 件)`],
            ['混淆分布', Object.entries(aa.confusion).map(([k, n]) => `${k}:${n}`).join(' · ')],
          ]) {
            const c = el('div', 'fh-policy-card is-static');
            c.append(el('span', 'fh-policy-lbl', l), el('strong', 'fh-policy-val', v));
            aaGrid.append(c);
          }
          msaSec.append(aaGrid);
        }

        const perCheck = this.msaReport.perCheck || [];
        const msaPageSize = 5;
        const msaTotalPages = Math.max(1, Math.ceil(perCheck.length / msaPageSize));
        if (this.msaPage >= msaTotalPages) this.msaPage = msaTotalPages - 1;
        const tbl = el('div', 'fh-msa-table');
        const hdr = el('div', 'fh-msa-row is-head');
        for (const h of ['检测项', '重复性 σ', '6σ 波动', '最大极差', '%P/T', '%GRR / NDC', '分级']) {
          hdr.append(el('span', '', h));
        }
        tbl.append(hdr);
        for (const row of perCheck.slice(this.msaPage * msaPageSize, (this.msaPage + 1) * msaPageSize)) {
          const rm = AIAG_META[row.aiagGrade] || AIAG_META.PASS;
          const tr = el('button', 'fh-msa-row');
          tr.type = 'button';
          tr.append(
            el('strong', '', row.title),
            el('span', '', `${row.sigmaRepeat} ${row.unit}`),
            el('span', '', `${row.spread6s} ${row.unit}`),
            el('span', '', `${row.maxRange} ${row.unit}`),
            el('span', '', row.pctTolerance != null ? `${row.pctTolerance}%` : '—'),
            el('span', '', `${row.pctGrrTv}% / ${row.ndc ?? '—'}`),
            el('span', `fh-pill is-${rm.tone === 'warn' ? 'fault' : rm.tone}`, row.aiagGrade),
          );
          tr.onclick = () => {
            this.msaExpandedCheckId = this.msaExpandedCheckId === row.checkId ? null : row.checkId;
            this.renderManual();
          };
          tbl.append(tr);

          if (this.msaExpandedCheckId === row.checkId && row.partRows?.length) {
            const sub = el('div', 'fh-msa-detail');
            for (const pr of row.partRows.slice(0, 3)) {
              sub.append(el('div', 'fh-msa-part-line', `${pr.sampleName}  |  均值 ${pr.mean} ${row.unit}  |  极差 ${pr.range}`));
            }
            tbl.append(sub);
          }
        }
        msaSec.append(tbl);
        if (msaTotalPages > 1) {
          msaSec.append(this._buildTouchPager(this.msaPage, msaTotalPages, p => { this.msaPage = p; this.renderManual(); }, {totalItems: perCheck.length}));
        }
      }
      wrap.append(msaSec);

      // Compact 4-column Interlock Drill Bar
      const drillSec = el('section', 'fh-card-panel fh-drill-sec');
      const drillHead = el('div', 'fh-panel-head');
      drillHead.append(
        el('h3', '', '异常联锁演练'),
        el('span', 'fh-panel-sub', this.faultSimulation ? '演练已开启' : '当前：正常实算'),
      );
      drillSec.append(drillHead);
      const drillGrid = el('div', 'fh-drill-grid');
      const hasPadc = this.bundle.contracts.output.checks.some(c => c.id === 'chk_padc_normal');
      for (const [id, title] of [
        [null, '正常实算'],
        ['upstream_gate_fail', '模拟前置定位失败 (BLOCKED)'],
        ['padc_not_found', hasPadc ? '模拟 padC 未检出 (NOT_FOUND)' : '模拟特征未收敛 (NOT_FOUND)'],
        ['compute_timeout', '模拟算子超时 (FAULT)'],
      ]) {
        const b = el('button', 'fh-sim-pill fh-drill-tile', title);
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
        drillGrid.append(b);
      }
      drillSec.append(drillGrid);
      wrap.append(drillSec);
    } else if (this.manualSubTab === 'ops') {
      const storSec = el('section', 'fh-card-panel');
      const storHead = el('div', 'fh-panel-head');
      const sp = this.storagePolicy;
      const freeGb = sp.realFreeGb ?? sp.simulatedFreeGb;
      const totalGb = sp.realTotalGb ?? sp.simulatedTotalGb;
      const usedPct = Math.max(0, Math.min(100, sp.realUsedPct ?? Math.round(((totalGb - freeGb) / Math.max(1, totalGb)) * 100)));
      storHead.append(
        el('h3', '', '磁盘与存图策略'),
        el('span', 'fh-panel-sub', `剩余 ${freeGb} GB / ${totalGb} GB（已用 ${usedPct}%）`),
      );
      if (this.nativeAvailable) {
        const cleanNowBtn = el('button', 'fh-foot-btn', '立即清理过期 OK 图');
        cleanNowBtn.type = 'button';
        cleanNowBtn.onclick = async () => {
          try {
            const receipt = await nativeFactoryBridge.executeCleanup();
            await this._syncNativeStatus();
            this._toast(`清理完成：删除 ${receipt.deletedFiles} 张，释放 ${receipt.freedMb} MB`, 'ok');
          } catch (err) {
            this._toast(String(err?.message || err), 'error');
          }
        };
        storHead.append(cleanNowBtn);
      }
      storSec.append(storHead);

      const track = el('div', 'fh-disk-track');
      const fill = el('div', `fh-disk-fill${usedPct >= 85 ? ' is-danger' : usedPct >= 70 ? ' is-warn' : ''}`);
      fill.style.width = `${usedPct}%`;
      track.append(fill);
      storSec.append(track);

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
      const saveBtn = el('button', `fh-policy-card fh-save-pill${this.imageSaveMode === 'all' ? ' is-on is-save-all' : ''}`);
      saveBtn.type = 'button';
      saveBtn.disabled = this.nativeAvailable && !this._can('station.manage');
      saveBtn.append(
        el('span', 'fh-policy-lbl', '存图模式'),
        el('strong', 'fh-policy-val', this.imageSaveMode === 'all' ? '全量存图 (OK+NG)' : '仅存 NG / 故障'),
      );
      saveBtn.onclick = () => this._toggleSaveMode();

      const dayBtn = el('button', `fh-policy-card${sp.enableByDays ? ' is-on' : ''}`);
      dayBtn.type = 'button';
      dayBtn.append(el('span', 'fh-policy-lbl', 'OK 图保留天数'), el('strong', 'fh-policy-val', sp.enableByDays ? `${sp.retainDays} 天` : '已关闭'));
      dayBtn.onclick = () => this.keypad.open({
        mode: 'number', allowNegative: false, allowDecimal: false,
        title: 'OK 原图保留天数',
        value: sp.retainDays, min: 1, max: 365, unit: '天',
        presets: [{label: '7 天', value: 7}, {label: '14 天', value: 14}, {label: '30 天', value: 30}],
        onCommit: async v => { sp.enableByDays = true; sp.retainDays = Math.round(v); await syncPolicyNative(); this.renderManual(); },
      });

      const gbBtn = el('button', `fh-policy-card${sp.enableBySpace ? ' is-on' : ''}`);
      gbBtn.type = 'button';
      gbBtn.append(el('span', 'fh-policy-lbl', '空间警戒线'), el('strong', 'fh-policy-val', sp.enableBySpace ? `< ${sp.triggerFreeGb} GB` : '已关闭'));
      gbBtn.onclick = () => this.keypad.open({
        mode: 'number', allowNegative: false, allowDecimal: false,
        title: '磁盘剩余空间触发清理阈值',
        value: sp.triggerFreeGb, min: 10, max: 400, unit: 'GB',
        presets: [{label: '20 GB', value: 20}, {label: '50 GB', value: 50}, {label: '100 GB', value: 100}],
        onCommit: async v => { sp.enableBySpace = true; sp.triggerFreeGb = Math.round(v); await syncPolicyNative(); this.renderManual(); },
      });

      const lockBtn = el('button', `fh-policy-card${sp.protectNgAndFault ? ' is-on' : ''}`);
      lockBtn.type = 'button';
      lockBtn.append(el('span', 'fh-policy-lbl', 'NG / 故障图防误删'), el('strong', 'fh-policy-val', sp.protectNgAndFault ? '已锁定' : '未锁定'));
      lockBtn.onclick = async () => {
        sp.protectNgAndFault = !sp.protectNgAndFault;
        await syncPolicyNative();
        this._logAudit('RETENTION_POLICY_CHANGED', `NG/FAULT 保护锁置为 ${sp.protectNgAndFault ? '开启' : '关闭'}`);
        this.renderManual();
      };
      polRow.append(saveBtn, dayBtn, gbBtn, lockBtn);
      storSec.append(polRow);
      wrap.append(storSec);

      if (this.nativeAvailable && this.nativeStatus) {
        const opsSec = el('section', 'fh-card-panel');
        const opsHead = el('div', 'fh-panel-head');
        opsHead.append(el('h3', '', '工业 IO 与局域网看板'));
        const audits = this.nativeStatus.recentAudit || [];
        if (audits.length) {
          const audToggle = el('button', 'fh-foot-btn', this.showAuditLog ? '隐藏审计' : `操作审计 (${audits.length})`);
          audToggle.type = 'button';
          audToggle.onclick = () => { this.showAuditLog = !this.showAuditLog; this.renderManual(); };
          opsHead.append(audToggle);
        }
        opsSec.append(opsHead);

        const io = this.nativeStatus.io;
        const bitsStr = (io.outputBits || 0).toString(2).padStart(5, '0');
        const opsGrid = el('div', 'fh-policy-grid');
        const ioCard = el('div', 'fh-policy-card is-static');
        ioCard.append(el('span', 'fh-policy-lbl', 'IO 输出通道'), el('strong', 'fh-policy-val', `DO5..1=${bitsStr} (#${io.pulseCount})`));
        opsGrid.append(ioCard);

        const jogBtn = el('button', 'fh-policy-card');
        jogBtn.type = 'button';
        jogBtn.disabled = !this._can('maintenance.perform') || this.machineState !== 'MAINTENANCE';
        jogBtn.append(el('span', 'fh-policy-lbl', '维护态 IO 点动'), el('strong', 'fh-policy-val', this.machineState === 'MAINTENANCE' ? '发送 DO1+DO2' : '需切维护态'));
        jogBtn.onclick = async () => {
          try {
            const status = await nativeFactoryBridge.manualIoJog(0b00011);
            this._applyNativeStatus(status);
            this.renderManual();
            this._toast('维护态 IO 点动脉冲已发出', 'ok');
          } catch (err) {
            this._toast(String(err?.message || err), 'error');
          }
        };
        opsGrid.append(jogBtn);

        const wvOn = Boolean(this.nativeStatus.webvisuRunning);
        const wvBtn = el('button', `fh-policy-card${wvOn ? ' is-on' : ''}`);
        wvBtn.type = 'button';
        wvBtn.disabled = !this._can('station.manage');
        wvBtn.append(el('span', 'fh-policy-lbl', '局域网只读看板'), el('strong', 'fh-policy-val', wvOn ? `${this.nativeStatus.webvisuUrl}` : '点击启动'));
        wvBtn.onclick = async () => {
          try {
            const status = await nativeFactoryBridge.toggleWebVisu(!wvOn);
            this._applyNativeStatus(status);
            this.renderManual();
            this._toast(status.webvisuRunning ? `已启动：${status.webvisuUrl}` : '已关闭', 'info');
          } catch (err) {
            this._toast(String(err?.message || err), 'error');
          }
        };
        opsGrid.append(wvBtn);
        opsSec.append(opsGrid);

        if (this.showAuditLog && audits.length) {
          const pageSize = 5;
          const totalPages = Math.max(1, Math.ceil(audits.length / pageSize));
          if (this.auditPage >= totalPages) this.auditPage = totalPages - 1;
          const audTbl = el('div', 'fh-ind-table');
          for (const rec of audits.slice(this.auditPage * pageSize, (this.auditPage + 1) * pageSize)) {
            const diffStr = (rec.changedFields || []).slice(0, 3).map(f => `${f.name}:${f.oldValue || '∅'}→${f.newValue}`).join('；') || '—';
            const r = el('div', 'fh-ind-row is-audit-row');
            r.append(
              el('span', 'fh-muted', rec.timestamp.slice(5, 19).replace('T', ' ')),
              el('strong', '', rec.actorDisplayName),
              el('span', '', `${rec.action} · ${diffStr}`),
            );
            audTbl.append(r);
          }
          opsSec.append(audTbl);
          if (totalPages > 1) {
            opsSec.append(this._buildTouchPager(this.auditPage, totalPages, p => { this.auditPage = p; this.renderManual(); }, {totalItems: audits.length}));
          }
        }
        wrap.append(opsSec);
      }
    } else if (this.manualSubTab === 'hardware') {
      this._renderHardwareManualView(wrap);
    } else {
      // ── Sub-tab 3: Option B — Keyence/Omron ISA-101 Light Master-Detail Fault Screen ──
      const allAlarms = [...(this.bundle.contracts.alarmCatalog || [])].sort((a, b) =>
        (b.code === this.focusedAlarmCode ? 1 : 0) - (a.code === this.focusedAlarmCode ? 1 : 0),
      );
      const filteredAlarms = allAlarms.filter(a => {
        if (this.alarmFilter === 'stop') return a.stopLine || a.severity === 'STOP';
        if (this.alarmFilter === 'warn') return !a.stopLine && a.severity !== 'STOP';
        return true;
      });
      const pageSize = 5;
      const totalPages = Math.max(1, Math.ceil(filteredAlarms.length / pageSize));
      if (this.alarmPage >= totalPages) this.alarmPage = totalPages - 1;
      const pageAlarms = filteredAlarms.slice(this.alarmPage * pageSize, (this.alarmPage + 1) * pageSize);

      if (!this.selectedAlarmCode || !filteredAlarms.some(a => a.code === this.selectedAlarmCode)) {
        this.selectedAlarmCode = pageAlarms[0]?.code || filteredAlarms[0]?.code || null;
      }
      const activeAlarm = filteredAlarms.find(a => a.code === this.selectedAlarmCode) || pageAlarms[0] || null;

      const split = el('div', 'fh-fault-master-detail');

      // LEFT RAIL (36%): Fault Directory + Filter + 5 large buttons/page + bottom pager
      const leftRail = el('aside', 'fh-fault-rail');
      leftRail.append(el('div', 'fh-fault-rail-title', '故障目录'));

      const filterBar = el('div', 'fh-fault-filters');
      for (const [fid, flbl] of [['all', '全部'], ['stop', '停线'], ['warn', '预警']]) {
        const fb = el('button', 'fh-fault-filter-btn', flbl);
        fb.type = 'button';
        fb.setAttribute('aria-pressed', String(this.alarmFilter === fid));
        fb.onclick = () => {
          this.alarmFilter = fid;
          this.alarmPage = 0;
          this.selectedAlarmCode = null;
          this.renderManual();
        };
        filterBar.append(fb);
      }
      leftRail.append(filterBar);

      const listEl = el('div', 'fh-fault-list');
      for (const alm of pageAlarms) {
        const isStop = Boolean(alm.stopLine || alm.severity === 'STOP');
        const isSel = activeAlarm?.code === alm.code;
        const isFoc = this.focusedAlarmCode === alm.code;
        const item = el('button', `fh-alarm-card fh-fault-item is-${isStop ? 'stop' : 'warn'}${isSel ? ' is-selected' : ''}${isFoc ? ' is-focused' : ''}`);
        item.type = 'button';
        item.dataset.alarmCode = alm.code;
        const meta = el('div', 'fh-fault-item-meta');
        meta.append(
          el('strong', 'fh-fault-item-code', alm.code),
          el('span', 'fh-fault-item-title', alm.title),
        );
        item.append(meta);
        if (isSel) {
          item.append(el('span', 'fh-fault-item-tag', isStop ? '停线' : '预警'));
        }
        item.onclick = () => {
          this.selectedAlarmCode = alm.code;
          this.renderManual();
        };
        listEl.append(item);
      }
      leftRail.append(listEl);

      const railPager = el('div', 'fh-fault-pager');
      const prevBtn = el('button', 'fh-page-btn fh-fault-pg-btn', '‹ 上一页');
      const nextBtn = el('button', 'fh-page-btn fh-fault-pg-btn', '下一页 ›');
      prevBtn.type = nextBtn.type = 'button';
      prevBtn.disabled = this.alarmPage <= 0;
      nextBtn.disabled = this.alarmPage >= totalPages - 1;
      prevBtn.onclick = () => {
        this.alarmPage = Math.max(0, this.alarmPage - 1);
        this.selectedAlarmCode = filteredAlarms[this.alarmPage * pageSize]?.code || null;
        this.renderManual();
      };
      nextBtn.onclick = () => {
        this.alarmPage = Math.min(totalPages - 1, this.alarmPage + 1);
        this.selectedAlarmCode = filteredAlarms[this.alarmPage * pageSize]?.code || null;
        this.renderManual();
      };
      railPager.append(prevBtn, el('span', 'fh-page-info', `${this.alarmPage + 1} / ${totalPages}`), nextBtn);
      leftRail.append(railPager);

      // RIGHT WORKSPACE (64%): Single-Fault Troubleshooting Sheet
      const rightPane = el('section', 'fh-fault-detail');
      if (activeAlarm) {
        const isStop = Boolean(activeAlarm.stopLine || activeAlarm.severity === 'STOP');
        rightPane.append(el('div', 'fh-fault-detail-kicker', `${activeAlarm.code} · ${activeAlarm.title}`));

        const banner = el('div', 'fh-fault-banner');
        const bannerLeft = el('div', 'fh-fault-banner-left');
        bannerLeft.append(
          el('span', `fh-fault-sev-badge is-${isStop ? 'stop' : 'warn'}`, isStop ? '停线保护' : '预警提示'),
          el('h3', 'fh-fault-banner-title', `${activeAlarm.code}  ${activeAlarm.title}`),
        );
        banner.append(
          bannerLeft,
          el('span', 'fh-fault-impact', `影响：${activeAlarm.description || (isStop ? '停线保护，不计入不良' : '局部告警，继续监控')}`),
        );
        rightPane.append(banner);

        // Upper 2-column strip: Possible Causes + PLC Interlock Table
        const upperGrid = el('div', 'fh-fault-upper');
        const causeCard = el('div', 'fh-fault-box');
        causeCard.append(el('h4', '', '可能原因'));
        const causeUl = el('ul', 'fh-fault-ul');
        for (const cause of (activeAlarm.probableCauses || []).slice(0, 3)) {
          causeUl.append(el('li', '', String(cause).split(/[：:]/)[0].trim()));
        }
        causeCard.append(causeUl);

        const plcCard = el('div', 'fh-fault-box');
        plcCard.append(el('h4', '', 'PLC 与联锁信号'));
        const plcTbl = el('div', 'fh-plc-table');
        const r1 = el('div', 'fh-plc-row');
        r1.append(el('span', 'fh-plc-k', '信号位'), el('code', 'fh-plc-v', activeAlarm.plcBit || 'ALM_GENERAL'));
        const r2 = el('div', 'fh-plc-row');
        r2.append(el('span', 'fh-plc-k', '动作'), el('span', 'fh-plc-v', isStop ? '停线并保持当前工位状态' : '输出预警信号，保持运行'));
        plcTbl.append(r1, r2);
        plcCard.append(plcTbl);
        upperGrid.append(causeCard, plcCard);
        rightPane.append(upperGrid);

        // Lower section: Horizontal STEP 1 -> STEP 2 -> STEP 3 workflow
        const flowSec = el('div', 'fh-fault-steps-sec');
        flowSec.append(el('h4', '', '标准排障流程'));
        const stepsTrack = el('div', 'fh-fault-steps-track');
        const steps = (activeAlarm.operatorSteps || []).slice(0, 3);
        steps.forEach((stepText, idx) => {
          const [rawHead, rawDetail] = String(stepText).split(/[；;，,]/);
          const stepTitle = rawDetail ? rawHead.trim() : `排查步骤 ${idx + 1}`;
          const stepDesc = rawDetail ? stepText : stepText;
          const sc = el('div', 'fh-step-card');
          sc.append(
            el('span', 'fh-step-badge', `STEP ${idx + 1}`),
            el('strong', 'fh-step-title', stepTitle.length > 14 ? `${stepTitle.slice(0, 13)}…` : stepTitle),
            el('p', 'fh-step-desc', stepDesc),
          );
          stepsTrack.append(sc);
          if (idx < steps.length - 1) stepsTrack.append(el('span', 'fh-step-arrow', '→'));
        });
        flowSec.append(stepsTrack);
        rightPane.append(flowSec);

        // Bottom 3-button flat industrial action bar
        const actBar = el('div', 'fh-fault-actions');
        const toSetupBtn = el('button', 'fh-fault-act-btn', '前往模板配置');
        toSetupBtn.type = 'button';
        toSetupBtn.onclick = () => { this.activeTab = 'setup'; this.render(); };

        const toMsaBtn = el('button', 'fh-fault-act-btn', '执行 MSA 验机');
        toMsaBtn.type = 'button';
        toMsaBtn.onclick = () => {
          this.manualSubTab = 'verify';
          this.msaReport = runMsaStudy(this.bundle, this.bundle.goldenSamples || this.replayPool, {
            cycles: this.msaCycles,
            mode: this.msaMode,
            config: this.committedConfig,
          });
          this.msaPage = 0;
          this.renderManual();
        };

        const toMonitorBtn = el('button', 'fh-fault-act-btn', '返回主监控');
        toMonitorBtn.type = 'button';
        toMonitorBtn.onclick = () => { this.activeTab = 'monitor'; this.render(); };

        actBar.append(toSetupBtn, toMsaBtn, toMonitorBtn);
        rightPane.append(actBar);
      } else {
        rightPane.append(el('div', 'fh-status-line', '当前筛选条件下无告警项'));
      }

      split.append(leftRail, rightPane);
      wrap.append(split);
    }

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

  _renderHardwareManualView(wrap) {
    const shell = el('div', 'fh-hw-shell');
    if (!this.machine?.hasHardware()) {
      const empty = el('section', 'fh-hw-empty-card');
      empty.append(
        el('h3', '', '当前为纯视觉从站模式（未声明气缸 / 电缸 / PLC 点位）'),
        el('p', 'fh-muted', '导入 PLC 点表（CSV / JSON）后，系统将按标准工业模板自动装配顶栏状态灯、主监控初始化按键及本页的气缸、电缸、相机与光源手动联调台。'),
      );
      const actRow = el('div', 'fh-hw-empty-actions');
      const importBtn = el('button', 'fh-gate-exp-btn is-primary fh-hw-import-btn', '导入 PLC 点表 (CSV / JSON)');
      importBtn.type = 'button';
      importBtn.onclick = () => this.machineSpecInput?.click();

      const demoBtn = el('button', 'fh-gate-exp-btn fh-hw-demo-btn', '载入示例一体机配置（演示联调）');
      demoBtn.type = 'button';
      demoBtn.onclick = () => this._applyMachineSpec(
        createDemoIntegratedStationSpec(this.bundle?.manifest?.name || '视觉检测一体机'),
        '已载入示例一体机硬件配置（1 相机 · 2 光源 · 4 气缸 · 2 电缸）',
      );

      const tplBtn = el('button', 'fh-gate-exp-btn', '下载标准点表 CSV 模板');
      tplBtn.type = 'button';
      tplBtn.onclick = () => {
        const csv = [
          '类型,ID,名称,控制地址1,控制地址2,反馈地址1,反馈地址2,扩展配置',
          'PLC,plc_main,主控PLC,modbus_tcp,192.168.1.10:502,M100,X10,estopFb=X00;doorOpenFb=X01',
          '相机,cam_top,顶视主相机,MV-CS050-10GM,GigE,192.168.1.101,hardware,6500',
          '光源,light_ring,环形光源,CH1,COM3,185,strobe,',
          '气缸,cyl_clamp,定位夹紧气缸,Y12,Y13,X22,X23,',
          '电磁阀,cyl_reject,NG吹气电磁阀,Y16,,X26,,',
          '电缸,axis_x,X轴载台电缸,M201,D200,D210,M211,range=0..260;unit=mm;上料位:0;拍照位:125.5;下料位:240',
        ].join('\n');
        const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'agentcv-plc-point-table-template.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        this._toast('已下载标准 PLC 点表 CSV 模板', 'ok');
      };
      actRow.append(importBtn, demoBtn, tplBtn);
      empty.append(actRow);
      shell.append(empty);
      wrap.append(shell);
      return;
    }

    const spec = this.machine.spec;
    const safety = this.machine.safetySummary(this.machineState);

    // 1. Top Safety Status + Category Switcher + Import / Sim Strip
    const topBar = el('div', 'fh-spc-header-bar fh-hw-topbar');
    const leftGroup = el('div', 'fh-spc-head-left');
    leftGroup.append(
      el('span', `fh-spc-alert-tag is-${safety.manualAllowed ? 'ok' : 'ng'}`, safety.manualAllowed ? '可手动联调' : '手动已锁定'),
      el('span', 'fh-hw-safety-msg', safety.manualAllowed
        ? `PLC ${spec.plc.protocol.toUpperCase()} (${spec.plc.host}:${spec.plc.port}) · 按钮颜色严格由 PLC 反馈驱动`
        : safety.manualBlockers.join(' · ')),
    );

    const rightGroup = el('div', 'fh-spc-head-controls');
    const catSeg = el('div', 'fh-spc-seg-group');
    for (const [cid, clbl] of [
      ['cylinders', `气缸 / 电磁阀 (${spec.cylinders.length})`],
      ['axes', `电缸 / 伺服轴 (${spec.axes.length})`],
      ['vision', `相机与光源 (${spec.cameras.length + spec.lights.length})`],
    ]) {
      const b = el('button', 'fh-spc-seg-btn', clbl);
      b.type = 'button';
      b.dataset.hwTab = cid;
      b.setAttribute('aria-pressed', String(this.hardwareSubTab === cid));
      b.onclick = () => { this.hardwareSubTab = cid; this.renderManual(); };
      catSeg.append(b);
    }

    const simBtn = el('button', `fh-gate-size-btn${this.hardwareSimOpen ? ' is-on' : ''}`, '联调仿真');
    simBtn.type = 'button';
    simBtn.onclick = () => { this.hardwareSimOpen = !this.hardwareSimOpen; this.renderManual(); };

    const reimportBtn = el('button', 'fh-gate-size-btn', '导入点表');
    reimportBtn.type = 'button';
    reimportBtn.onclick = () => this.machineSpecInput?.click();

    rightGroup.append(catSeg, simBtn, reimportBtn);
    topBar.append(leftGroup, rightGroup);
    shell.append(topBar);

    // Optional compact PLC feedback & safety drill strip (hidden unless toggled)
    if (this.hardwareSimOpen) {
      const simStrip = el('div', 'fh-hw-sim-strip');
      simStrip.append(el('span', 'fh-hw-sim-lbl', 'PLC 反馈仿真（验证互锁与变色）：'));
      for (const [label, active, fn] of [
        ['急停触发', this.machine.plc.estop, () => { this.machine.plc.estop = !this.machine.plc.estop; this.render(); }],
        ['安全门打开', this.machine.plc.doorOpen, () => { this.machine.plc.doorOpen = !this.machine.plc.doorOpen; this.render(); }],
        ['PLC 断线', !this.machine.plc.connected, () => { this.machine.plc.connected = !this.machine.plc.connected; this.render(); }],
        ['气缸到位超时', this.machine.plc.simulateCylinderTimeout, () => { this.machine.plc.simulateCylinderTimeout = !this.machine.plc.simulateCylinderTimeout; this.renderManual(); }],
      ]) {
        const b = el('button', `fh-hw-sim-chip${active ? ' is-active' : ''}`, label);
        b.type = 'button';
        b.onclick = fn;
        simStrip.append(b);
      }
      const clearHwBtn = el('button', 'fh-hw-sim-chip', '清空硬件配置(切回纯视觉)');
      clearHwBtn.type = 'button';
      clearHwBtn.onclick = () => {
        this.hardwareSimOpen = false;
        this._applyMachineSpec(null, '已切回纯视觉从站模式');
      };
      simStrip.append(clearHwBtn);
      shell.append(simStrip);
    }

    // 2. Main Category Body (Zero Scroll, Fixed Viewport)
    if (this.hardwareSubTab === 'cylinders') {
      if (!spec.cylinders.length) {
        shell.append(el('div', 'fh-ngwall-empty', '未配置气缸或电磁阀'));
      } else {
        const pageSize = 4;
        const totalPages = Math.max(1, Math.ceil(spec.cylinders.length / pageSize));
        if (this.hardwareCylPage >= totalPages) this.hardwareCylPage = totalPages - 1;
        const slice = spec.cylinders.slice(this.hardwareCylPage * pageSize, (this.hardwareCylPage + 1) * pageSize);

        const grid = el('div', 'fh-hw-cyl-grid');
        for (const cyl of slice) {
          const st = this.machine.cylinders.get(cyl.id);
          const meta = this.machine.cylinderStatus(cyl.id);
          const il = this.machine.checkInterlock(cyl.interlockRule);
          const card = el('article', `fh-hw-cyl-card is-${meta.tone}`);
          card.dataset.cylId = cyl.id;

          const cHead = el('div', 'fh-hw-card-head');
          const nameWrap = el('div', 'fh-panel-title-wrap');
          const addrStr = [
            cyl.cmdExtend ? `控制:${cyl.cmdExtend}${cyl.cmdRetract ? '/' + cyl.cmdRetract : ''}` : '',
            cyl.fbExtended ? `反馈:${cyl.fbExtended}${cyl.fbRetracted ? '/' + cyl.fbRetracted : ''}` : '',
          ].filter(Boolean).join(' · ');
          nameWrap.append(
            el('strong', 'fh-hw-card-title', cyl.name),
            el('span', 'fh-hw-card-addr', `${cyl.type === 'single_acting' ? '单控电磁阀' : '双控气缸'}${addrStr ? ` · ${addrStr}` : ''}`),
          );
          cHead.append(nameWrap, el('span', `fh-hw-status-pill is-${meta.tone}`, meta.label));
          card.append(cHead);

          const fbStrip = el('div', 'fh-hw-fb-strip');
          fbStrip.append(
            el('span', `fh-hw-led-tag${st?.fbExtended ? ' is-on' : ''}`, `${cyl.extendLabel}磁簧: ${st?.fbExtended ? 'ON' : 'OFF'}`),
            ...(cyl.type === 'double_acting'
              ? [el('span', `fh-hw-led-tag${st?.fbRetracted ? ' is-on' : ''}`, `${cyl.retractLabel}磁簧: ${st?.fbRetracted ? 'ON' : 'OFF'}`)]
              : []),
          );
          card.append(fbStrip);

          if (!il.ok) {
            card.append(el('div', 'fh-hw-interlock-warn', `⛔ 互锁阻塞：${il.reason}`));
          }

          const btnRow = el('div', 'fh-hw-cyl-btns');
          const extBtn = el(
            'button',
            `fh-hw-act-btn${st?.fbExtended ? ' is-fb-on' : st?.moving === 'extending' ? ' is-moving' : ''}`,
            cyl.extendLabel,
          );
          extBtn.type = 'button';
          extBtn.dataset.action = 'extend';
          extBtn.disabled = !safety.manualAllowed || !il.ok;
          extBtn.onclick = () => {
            const res = this.machine.commandCylinder(cyl.id, 'extend', this.machineState);
            if (!res.ok) this._toast(res.reason, 'error');
          };

          const retBtn = el(
            'button',
            `fh-hw-act-btn${st?.fbRetracted ? ' is-fb-idle-on' : st?.moving === 'retracting' ? ' is-moving' : ''}`,
            cyl.retractLabel,
          );
          retBtn.type = 'button';
          retBtn.dataset.action = 'retract';
          retBtn.disabled = !safety.manualAllowed;
          retBtn.onclick = () => {
            const res = this.machine.commandCylinder(cyl.id, 'retract', this.machineState);
            if (!res.ok) this._toast(res.reason, 'error');
          };

          btnRow.append(extBtn, retBtn);
          card.append(btnRow);
          grid.append(card);
        }
        shell.append(grid);
        if (totalPages > 1) {
          shell.append(this._buildTouchPager(this.hardwareCylPage, totalPages, p => { this.hardwareCylPage = p; this.renderManual(); }, {totalItems: spec.cylinders.length}));
        }
      }
    } else if (this.hardwareSubTab === 'axes') {
      if (!spec.axes.length) {
        shell.append(el('div', 'fh-ngwall-empty', '未配置电缸或伺服轴'));
      } else {
        if (!this.hardwareAxisId || !spec.axes.some(a => a.id === this.hardwareAxisId)) {
          this.hardwareAxisId = spec.axes[0].id;
        }
        const activeAxis = spec.axes.find(a => a.id === this.hardwareAxisId) || spec.axes[0];
        const ast = this.machine.axes.get(activeAxis.id);
        const il = this.machine.checkInterlock(activeAxis.interlockRule);

        const split = el('div', 'fh-hw-axis-split');

        const rail = el('aside', 'fh-spc-rail');
        rail.append(el('div', 'fh-fault-rail-title', `电缸 / 轴目录 (${spec.axes.length})`));
        const list = el('div', 'fh-spc-dir-list');
        for (const a of spec.axes) {
          const s = this.machine.axes.get(a.id);
          const isSel = a.id === activeAxis.id;
          const tone = s?.fault ? 'ng' : s?.moving ? 'warn' : s?.homed ? 'ok' : 'monitor';
          const item = el('button', `fh-spc-dir-item is-${tone}${isSel ? ' is-selected' : ''}`);
          item.type = 'button';
          item.dataset.axisId = a.id;
          const top = el('div', 'fh-spc-dir-top');
          top.append(
            el('strong', 'fh-spc-dir-title', a.name),
            el('span', `fh-spc-grade-tag is-${tone}`, s?.moving ? '运行中' : s?.homed ? '已回零' : '未回零'),
          );
          item.append(top, el('div', 'fh-spc-dir-sub', `${(s?.position ?? 0).toFixed(2)} ${a.unit}  ·  ${s?.enabled ? '已使能' : '断使能'}`));
          item.onclick = () => { this.hardwareAxisId = a.id; this.renderManual(); };
          list.append(item);
        }
        rail.append(list);

        const panel = el('section', 'fh-hw-axis-panel');
        const posBanner = el('div', 'fh-hw-pos-banner');
        const posLeft = el('div', 'fh-panel-title-wrap');
        posLeft.append(
          el('h3', 'fh-spc-head-title', `${activeAxis.name}（软限位 ${activeAxis.minPos} ~ ${activeAxis.maxPos} ${activeAxis.unit}）`),
          el('span', 'fh-hw-card-addr', `反馈位置:${activeAxis.fbPos || '—'} · 目标:${activeAxis.cmdMoveTarget || '—'} · 回零:${activeAxis.cmdHome || '—'}`),
        );
        const posVal = el('div', `fh-hw-pos-readout${ast?.moving ? ' is-moving' : ''}`, `${(ast?.position ?? 0).toFixed(2)} ${activeAxis.unit}`);
        posBanner.append(posLeft, posVal);
        panel.append(posBanner);

        const ledRow = el('div', 'fh-hw-fb-strip');
        for (const [lbl, on, tone] of [
          ['负限位 L-', ast?.limitNeg, 'warn'],
          ['原点 ORG', ast?.homed, 'ok'],
          ['正限位 L+', ast?.limitPos, 'warn'],
          ['伺服使能 SVON', ast?.enabled, 'ok'],
          ['运行中 BUSY', ast?.moving, 'warn'],
        ]) {
          ledRow.append(el('span', `fh-hw-led-tag${on ? ` is-on is-${tone}` : ''}`, `${lbl}: ${on ? 'ON' : 'OFF'}`));
        }
        panel.append(ledRow);

        if (!il.ok) {
          panel.append(el('div', 'fh-hw-interlock-warn', `⛔ 互锁阻塞：${il.reason}`));
        }

        const axisBody = el('div', 'fh-hw-axis-body');

        const jogBox = el('div', 'fh-spc-side-box');
        jogBox.append(el('div', 'fh-spc-box-title', '单轴使能与点动'));
        const svRow = el('div', 'fh-hw-cyl-btns');
        const enBtn = el('button', `fh-hw-act-btn${ast?.enabled ? ' is-fb-on' : ''}`, ast?.enabled ? '伺服使能 ON' : '伺服使能 OFF');
        enBtn.type = 'button';
        enBtn.disabled = !safety.manualAllowed;
        enBtn.onclick = () => this.machine.commandAxisEnable(activeAxis.id, !ast.enabled, this.machineState);

        const homeBtn = el('button', `fh-hw-act-btn${ast?.homed ? ' is-fb-on' : ''}`, '回原点 HOME');
        homeBtn.type = 'button';
        homeBtn.disabled = !safety.manualAllowed || !ast?.enabled || !il.ok;
        homeBtn.onclick = () => {
          const r = this.machine.commandAxisHome(activeAxis.id, this.machineState);
          if (!r.ok) this._toast(r.reason, 'error');
        };
        svRow.append(enBtn, homeBtn);
        jogBox.append(svRow);

        const stepRow = el('div', 'fh-hw-step-row');
        stepRow.append(el('span', 'fh-hw-sim-lbl', `点动步进 (${activeAxis.unit})：`));
        const stepSeg = el('div', 'fh-spc-seg-group');
        for (const sv of [0.1, 1, 10]) {
          const sb = el('button', 'fh-spc-seg-btn', String(sv));
          sb.type = 'button';
          sb.setAttribute('aria-pressed', String(ast?.step === sv));
          sb.onclick = () => { ast.step = sv; this.renderManual(); };
          stepSeg.append(sb);
        }
        stepRow.append(stepSeg);
        jogBox.append(stepRow);

        const jogBtns = el('div', 'fh-hw-cyl-btns');
        const jNeg = el('button', 'fh-hw-act-btn', `‹ JOG −${ast?.step || 1}`);
        const jPos = el('button', 'fh-hw-act-btn', `JOG +${ast?.step || 1} ›`);
        jNeg.type = jPos.type = 'button';
        jNeg.disabled = jPos.disabled = !safety.manualAllowed || !ast?.enabled || !il.ok;
        jNeg.onclick = () => {
          const r = this.machine.commandAxisMove(activeAxis.id, ast.position - (ast.step || 1), this.machineState);
          if (!r.ok) this._toast(r.reason, 'error');
        };
        jPos.onclick = () => {
          const r = this.machine.commandAxisMove(activeAxis.id, ast.position + (ast.step || 1), this.machineState);
          if (!r.ok) this._toast(r.reason, 'error');
        };
        jogBtns.append(jNeg, jPos);
        jogBox.append(jogBtns);

        const posBox = el('div', 'fh-spc-side-box');
        posBox.append(el('div', 'fh-spc-box-title', '预设工艺工位（一键定位）'));
        const posList = el('div', 'fh-spc-pol-list');
        if (!activeAxis.positions.length) {
          posList.append(el('div', 'fh-status-line', '未配置预设工位'));
        } else {
          for (const pos of activeAxis.positions) {
            const atPos = Math.abs((ast?.position ?? -999) - pos.value) < 0.05 && !ast?.moving;
            const row = el('button', `fh-hw-pos-row${atPos ? ' is-at-pos' : ''}`);
            row.type = 'button';
            row.dataset.posId = pos.id;
            row.disabled = !safety.manualAllowed || !ast?.enabled || !il.ok;
            row.append(
              el('strong', 'fh-hw-pos-name', pos.name),
              el('span', 'fh-hw-pos-val', `${pos.value.toFixed(2)} ${activeAxis.unit}`),
              el('span', `fh-hw-pos-go${atPos ? ' is-at-pos' : ''}`, atPos ? '✓ 到位' : '前往 ›'),
            );
            row.onclick = () => {
              const r = this.machine.commandAxisMove(activeAxis.id, pos.value, this.machineState);
              if (!r.ok) this._toast(r.reason, 'error');
            };
            posList.append(row);
          }
        }
        posBox.append(posList);

        axisBody.append(jogBox, posBox);
        panel.append(axisBody);
        split.append(rail, panel);
        shell.append(split);
      }
    } else {
      const visSplit = el('div', 'fh-hw-vision-split');

      const camPanel = el('section', 'fh-spc-side-box fh-hw-vis-col');
      camPanel.append(el('div', 'fh-spc-box-title', `工业相机连接 (${spec.cameras.length})`));
      if (!spec.cameras.length) {
        camPanel.append(el('div', 'fh-status-line', '未配置相机'));
      } else {
        for (const cam of spec.cameras) {
          const cs = this.machine.cameras.get(cam.id);
          const card = el('div', 'fh-hw-vis-card');
          const top = el('div', 'fh-hw-card-head');
          const info = el('div', 'fh-panel-title-wrap');
          info.append(
            el('strong', 'fh-hw-card-title', cam.name),
            el('span', 'fh-hw-card-addr', `${cam.model} · ${cam.interface} · ${cam.address} · ${cam.triggerMode === 'hardware' ? '硬触发' : '软触发'}`),
          );
          top.append(info, el('span', `fh-hw-status-pill is-${cs?.connected ? 'active' : 'fault'}`, cs?.connected ? '在线' : '已断开'));
          const acts = el('div', 'fh-hw-vis-acts');
          const expBtn = el('button', 'fh-gate-size-btn', `曝光 ${cs?.exposureUs || cam.exposureUs} μs`);
          expBtn.type = 'button';
          expBtn.disabled = !safety.manualAllowed;
          expBtn.onclick = () => this.keypad.open({
            mode: 'number', allowNegative: false, allowDecimal: false,
            title: `${cam.name} · 曝光时间`,
            value: cs.exposureUs, min: 50, max: 200000, unit: 'μs',
            presets: [{label: '3000 μs', value: 3000}, {label: '6500 μs', value: 6500}, {label: '12000 μs', value: 12000}],
            onCommit: v => { cs.exposureUs = Math.round(v); this.renderManual(); },
          });
          const toggleConn = el('button', 'fh-gate-size-btn', cs?.connected ? '断开测试' : '重新连接');
          toggleConn.type = 'button';
          toggleConn.onclick = () => { cs.connected = !cs.connected; this.render(); };
          const snapBtn = el('button', 'fh-gate-exp-btn is-primary', '软触发测试');
          snapBtn.type = 'button';
          snapBtn.disabled = !cs?.connected;
          snapBtn.onclick = () => { cs.lastTriggerAt = new Date().toLocaleTimeString(); this._toast(`${cam.name} 软触发取图成功`, 'ok'); this.renderManual(); };
          acts.append(expBtn, toggleConn, snapBtn);
          card.append(top, acts);
          camPanel.append(card);
        }
      }

      const lightPanel = el('section', 'fh-spc-side-box fh-hw-vis-col');
      lightPanel.append(el('div', 'fh-spc-box-title', `光源控制器通道 (${spec.lights.length})`));
      if (!spec.lights.length) {
        lightPanel.append(el('div', 'fh-status-line', '未配置光源通道'));
      } else {
        for (const lt of spec.lights) {
          const ls = this.machine.lights.get(lt.id);
          const card = el('div', 'fh-hw-vis-card');
          const top = el('div', 'fh-hw-card-head');
          const info = el('div', 'fh-panel-title-wrap');
          info.append(
            el('strong', 'fh-hw-card-title', `${lt.name} (${lt.channel})`),
            el('span', 'fh-hw-card-addr', `${lt.controller} · ${lt.mode === 'strobe' ? '频闪触发' : '常亮模式'}`),
          );
          const onBtn = el('button', `fh-hw-status-pill fh-hw-pill-btn is-${ls?.enabled ? 'active' : 'idle'}`, ls?.enabled ? '已点亮 ON' : '已关闭 OFF');
          onBtn.type = 'button';
          onBtn.disabled = !safety.manualAllowed;
          onBtn.onclick = () => { ls.enabled = !ls.enabled; this.renderManual(); };
          top.append(info, onBtn);

          const dimRow = el('div', 'fh-hw-light-row');
          const minus = el('button', 'fh-gate-size-btn', '−10');
          const valBtn = el('button', 'fh-hw-light-val', `亮度 ${ls?.brightness ?? 0} / 255`);
          const plus = el('button', 'fh-gate-size-btn', '+10');
          minus.type = valBtn.type = plus.type = 'button';
          minus.disabled = valBtn.disabled = plus.disabled = !safety.manualAllowed;
          minus.onclick = () => { ls.brightness = Math.max(0, ls.brightness - 10); this.renderManual(); };
          plus.onclick = () => { ls.brightness = Math.min(255, ls.brightness + 10); this.renderManual(); };
          valBtn.onclick = () => this.keypad.open({
            mode: 'number', allowNegative: false, allowDecimal: false,
            title: `${lt.name} · 亮度值`,
            value: ls.brightness, min: 0, max: 255, unit: '',
            presets: [{label: '100', value: 100}, {label: '180', value: 180}, {label: '255 满亮', value: 255}],
            onCommit: v => { ls.brightness = Math.max(0, Math.min(255, Math.round(v))); this.renderManual(); },
          });
          dimRow.append(minus, valBtn, plus);
          card.append(top, dimRow);
          lightPanel.append(card);
        }
      }

      visSplit.append(camPanel, lightPanel);
      shell.append(visSplit);
    }

    wrap.append(shell);
  }

  destroy() {
    clearInterval(this.authTimer);
    clearInterval(this.autoTimer);
    this._cancelPendingPreview();
    this.machine?.destroy();
    this.canvasMonitor.destroy();
    this.canvasSetup.destroy();
  }
}
