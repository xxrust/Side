/**
 * Standardized Hardware & PLC Equipment Contract (`agentcv-machine-spec-1`)
 * for Integrated Vision + Machine HMI stations.
 *
 * Architectural principles:
 * - Orthogonal to vision algorithm ontology (zero bloat on pure-vision stations).
 * - PLC owns deterministic safety interlocks and motion limits; HMI only sends
 *   command tags (`CMD`) and renders real-time colors strictly from PLC feedback (`FB`).
 * - Supports standard 5 industrial primitives: Machine/PLC, Cameras, Lights,
 *   Cylinders/Solenoid Valves, and Electric Cylinders/Servo Axes.
 */

export const MACHINE_SPEC_SCHEMA = 'agentcv-machine-spec-1';

const arr = v => (Array.isArray(v) ? v : []);
const num = (v, fb = null) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const str = (v, fb = '') => (typeof v === 'string' && v.trim() ? v.trim() : fb);

export function hasMachineHardware(spec) {
  if (!spec || typeof spec !== 'object') return false;
  return Boolean(
    spec.plc?.enabled
    || arr(spec.cameras).length > 0
    || arr(spec.lights).length > 0
    || arr(spec.cylinders).length > 0
    || arr(spec.axes).length > 0,
  );
}

export function normalizeMachineSpec(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const plcRaw = raw.plc && typeof raw.plc === 'object' ? raw.plc : {};
  const cameras = arr(raw.cameras).filter(c => c && typeof c === 'object').map((c, idx) => ({
    id: str(c.id, `cam_${idx + 1}`),
    name: str(c.name, `相机 ${idx + 1}`),
    model: str(c.model, '工业面阵相机'),
    interface: ['GigE', 'USB3', 'CoaXPress', 'CameraLink'].includes(c.interface) ? c.interface : 'GigE',
    address: str(c.address, `192.168.1.${101 + idx}`),
    triggerMode: c.triggerMode === 'software' ? 'software' : 'hardware',
    exposureUs: num(c.exposureUs, 8000),
  }));
  const lights = arr(raw.lights).filter(l => l && typeof l === 'object').map((l, idx) => ({
    id: str(l.id, `light_${idx + 1}`),
    name: str(l.name, `光源通道 ${idx + 1}`),
    channel: str(l.channel, `CH${idx + 1}`),
    controller: str(l.controller, 'COM1 / 4CH'),
    brightness: Math.max(0, Math.min(255, Math.round(num(l.brightness, 160)))),
    mode: l.mode === 'strobe' ? 'strobe' : 'continuous',
    enabled: l.enabled !== false,
  }));
  const cylinders = arr(raw.cylinders).filter(c => c && typeof c === 'object').map((c, idx) => ({
    id: str(c.id, `cyl_${idx + 1}`),
    name: str(c.name, `气缸 ${idx + 1}`),
    type: c.type === 'single_acting' ? 'single_acting' : 'double_acting',
    extendLabel: str(c.extendLabel, c.type === 'single_acting' ? '通气动作' : '伸出'),
    retractLabel: str(c.retractLabel, c.type === 'single_acting' ? '断气复位' : '缩回'),
    cmdExtend: str(c.cmdExtend, ''),
    cmdRetract: str(c.cmdRetract, ''),
    fbExtended: str(c.fbExtended, ''),
    fbRetracted: str(c.fbRetracted, ''),
    timeoutMs: Math.max(300, Math.round(num(c.timeoutMs, 3000))),
    interlockRule: c.interlockRule && typeof c.interlockRule === 'object' ? {
      description: str(c.interlockRule.description, '前置安全互锁条件'),
      requiresCylinderId: str(c.interlockRule.requiresCylinderId, '') || null,
      requiresState: ['extended', 'retracted'].includes(c.interlockRule.requiresState) ? c.interlockRule.requiresState : null,
      requiresAxisId: str(c.interlockRule.requiresAxisId, '') || null,
      minPos: num(c.interlockRule.minPos, null),
      maxPos: num(c.interlockRule.maxPos, null),
    } : null,
  }));
  const axes = arr(raw.axes).filter(a => a && typeof a === 'object').map((a, idx) => {
    const minPos = num(a.minPos, 0);
    const maxPos = num(a.maxPos, 300);
    return {
      id: str(a.id, `axis_${idx + 1}`),
      name: str(a.name, `电缸 ${idx + 1}`),
      unit: str(a.unit, 'mm'),
      minPos,
      maxPos,
      defaultStep: Math.max(0.05, num(a.defaultStep, 1)),
      cmdEnable: str(a.cmdEnable, ''),
      cmdHome: str(a.cmdHome, ''),
      cmdJogNeg: str(a.cmdJogNeg, ''),
      cmdJogPos: str(a.cmdJogPos, ''),
      cmdMoveTarget: str(a.cmdMoveTarget, ''),
      fbEnabled: str(a.fbEnabled, ''),
      fbHomed: str(a.fbHomed, ''),
      fbPos: str(a.fbPos, ''),
      fbLimitNeg: str(a.fbLimitNeg, ''),
      fbLimitPos: str(a.fbLimitPos, ''),
      fbFault: str(a.fbFault, ''),
      positions: arr(a.positions).filter(p => p && typeof p === 'object' && num(p.value, null) != null).map((p, pi) => ({
        id: str(p.id, `pos_${pi + 1}`),
        name: str(p.name, `工位 ${pi + 1}`),
        value: Number(p.value),
      })),
      interlockRule: a.interlockRule && typeof a.interlockRule === 'object' ? {
        description: str(a.interlockRule.description, '前置安全互锁条件'),
        requiresCylinderId: str(a.interlockRule.requiresCylinderId, '') || null,
        requiresState: ['extended', 'retracted'].includes(a.interlockRule.requiresState) ? a.interlockRule.requiresState : null,
        requiresAxisId: str(a.interlockRule.requiresAxisId, '') || null,
        minPos: num(a.interlockRule.minPos, null),
        maxPos: num(a.interlockRule.maxPos, null),
      } : null,
    };
  });

  const plcEnabled = Boolean(plcRaw.enabled || cylinders.length || axes.length || plcRaw.host);
  const spec = {
    schema: MACHINE_SPEC_SCHEMA,
    deploymentMode: (cylinders.length || axes.length || raw.deploymentMode === 'integrated_station')
      ? 'integrated_station'
      : 'vision_only',
    plc: {
      enabled: plcEnabled,
      protocol: ['modbus_tcp', 'opc_ua', 's7', 'mc', 'digital_io'].includes(plcRaw.protocol) ? plcRaw.protocol : 'modbus_tcp',
      host: str(plcRaw.host, '192.168.1.10'),
      port: Math.round(num(plcRaw.port, 502)),
      pollMs: Math.max(20, Math.round(num(plcRaw.pollMs, 100))),
      signals: {
        homeCmd: str(plcRaw.signals?.homeCmd, ''),
        homedFb: str(plcRaw.signals?.homedFb, ''),
        startCmd: str(plcRaw.signals?.startCmd, ''),
        stopCmd: str(plcRaw.signals?.stopCmd, ''),
        resetCmd: str(plcRaw.signals?.resetCmd, ''),
        estopFb: str(plcRaw.signals?.estopFb, ''),
        doorOpenFb: str(plcRaw.signals?.doorOpenFb, ''),
      },
    },
    cameras,
    lights,
    cylinders,
    axes,
  };
  return hasMachineHardware(spec) ? spec : null;
}

export function lintMachineSpec(spec) {
  const issues = [];
  if (!spec || typeof spec !== 'object') return issues;

  const cylIds = new Set();
  for (const c of arr(spec.cylinders)) {
    if (cylIds.has(c.id)) {
      issues.push({severity: 'error', code: 'MACHINE_DUPLICATE_ID', path: `contracts.machineSpec.cylinders.${c.id}`, message: `气缸 ID「${c.id}」重复。`});
    }
    cylIds.add(c.id);
    if (!c.cmdExtend) {
      issues.push({severity: 'warning', code: 'MACHINE_CYLINDER_NO_CMD', path: `contracts.machineSpec.cylinders.${c.id}`, message: `气缸「${c.name}」未绑定伸出/动作 PLC 控制地址。`});
    }
    if (c.type === 'double_acting' && (!c.fbExtended || !c.fbRetracted)) {
      issues.push({severity: 'warning', code: 'MACHINE_CYLINDER_NO_FEEDBACK', path: `contracts.machineSpec.cylinders.${c.id}`, message: `双控气缸「${c.name}」缺少到位磁簧反馈地址，HMI 无法确认真实到位状态。`});
    }
  }

  const axisIds = new Set();
  for (const a of arr(spec.axes)) {
    if (axisIds.has(a.id)) {
      issues.push({severity: 'error', code: 'MACHINE_DUPLICATE_ID', path: `contracts.machineSpec.axes.${a.id}`, message: `电缸/轴 ID「${a.id}」重复。`});
    }
    axisIds.add(a.id);
    if (a.minPos >= a.maxPos) {
      issues.push({severity: 'error', code: 'MACHINE_AXIS_RANGE_INVALID', path: `contracts.machineSpec.axes.${a.id}`, message: `轴「${a.name}」软限位无效（minPos ${a.minPos} >= maxPos ${a.maxPos}）。`});
    }
    for (const pos of arr(a.positions)) {
      if (pos.value < a.minPos || pos.value > a.maxPos) {
        issues.push({severity: 'error', code: 'MACHINE_AXIS_POS_OUT_OF_RANGE', path: `contracts.machineSpec.axes.${a.id}.positions.${pos.id}`, message: `轴「${a.name}」工位「${pos.name}」(${pos.value}) 超出软限位 [${a.minPos}, ${a.maxPos}]。`});
      }
    }
  }

  // Validate interlock references
  for (const [kind, list] of [['cylinders', arr(spec.cylinders)], ['axes', arr(spec.axes)]]) {
    for (const item of list) {
      const rule = item.interlockRule;
      if (!rule) continue;
      if (rule.requiresCylinderId && !cylIds.has(rule.requiresCylinderId)) {
        issues.push({severity: 'error', code: 'MACHINE_INTERLOCK_DANGLING', path: `contracts.machineSpec.${kind}.${item.id}.interlockRule`, message: `「${item.name}」互锁引用了不存在的气缸 ${rule.requiresCylinderId}。`});
      }
      if (rule.requiresAxisId && !axisIds.has(rule.requiresAxisId)) {
        issues.push({severity: 'error', code: 'MACHINE_INTERLOCK_DANGLING', path: `contracts.machineSpec.${kind}.${item.id}.interlockRule`, message: `「${item.name}」互锁引用了不存在的电缸/轴 ${rule.requiresAxisId}。`});
      }
    }
  }

  return issues;
}

/**
 * Parse a standard industrial PLC Point-Table CSV into a normalized `machineSpec`.
 * Expected columns (header optional, Chinese or English):
 *   类型, ID, 名称, 控制地址1, 控制地址2, 反馈地址1, 反馈地址2, 扩展配置(工位/限位/接口/亮度)
 * Supported types: 气缸 / 电磁阀 / cylinder / valve, 电缸 / 伺服 / axis, 相机 / camera, 光源 / light, PLC / 整机 / machine
 */
export function parsePlcPointTableCsv(csvText) {
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'));
  const warnings = [];
  const raw = {
    schema: MACHINE_SPEC_SCHEMA,
    deploymentMode: 'integrated_station',
    plc: {enabled: false, protocol: 'modbus_tcp', host: '192.168.1.10', port: 502, pollMs: 100, signals: {}},
    cameras: [],
    lights: [],
    cylinders: [],
    axes: [],
  };

  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split(/[,\t]/).map(c => c.trim());
    const typeRaw = (cols[0] || '').toLowerCase();
    if (i === 0 && /^(类型|type|设备类型|category)$/i.test(typeRaw)) continue;
    const id = cols[1] || '';
    const name = cols[2] || id || `设备${i + 1}`;
    const c3 = cols[3] || '';
    const c4 = cols[4] || '';
    const c5 = cols[5] || '';
    const c6 = cols[6] || '';
    const extra = cols.slice(7).join(',').trim();

    if (/^(plc|整机|machine|主控)$/i.test(typeRaw)) {
      raw.plc.enabled = true;
      if (c3) raw.plc.protocol = c3.toLowerCase();
      if (c4) {
        const [h, p] = c4.split(':');
        if (h) raw.plc.host = h;
        if (p && Number.isFinite(Number(p))) raw.plc.port = Number(p);
      }
      if (c5) raw.plc.signals.homeCmd = c5;
      if (c6) raw.plc.signals.homedFb = c6;
      if (extra) {
        for (const pair of extra.split(/[;；]/)) {
          const [k, v] = pair.split('=').map(s => s.trim());
          if (k && v) raw.plc.signals[k] = v;
        }
      }
    } else if (/^(气缸|电磁阀|cylinder|valve|单控气缸|双控气缸)$/i.test(typeRaw)) {
      raw.plc.enabled = true;
      const isSingle = /电磁阀|valve|单控/i.test(typeRaw) || !c4;
      raw.cylinders.push({
        id: id || `cyl_${raw.cylinders.length + 1}`,
        name,
        type: isSingle ? 'single_acting' : 'double_acting',
        cmdExtend: c3,
        cmdRetract: c4,
        fbExtended: c5,
        fbRetracted: c6,
      });
    } else if (/^(电缸|伺服|轴|axis|servo)$/i.test(typeRaw)) {
      raw.plc.enabled = true;
      const positions = [];
      let minPos = 0, maxPos = 300, unit = 'mm';
      if (extra) {
        for (const token of extra.split(/[;；|]/).map(s => s.trim()).filter(Boolean)) {
          const mRange = token.match(/^range\s*=\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)$/i);
          const mUnit = token.match(/^unit\s*=\s*(.+)$/i);
          const mPos = token.match(/^([^:=]+)[:=]\s*(-?\d+(?:\.\d+)?)$/);
          if (mRange) { minPos = Number(mRange[1]); maxPos = Number(mRange[2]); }
          else if (mUnit) { unit = mUnit[1].trim(); }
          else if (mPos) { positions.push({id: `p_${positions.length + 1}`, name: mPos[1].trim(), value: Number(mPos[2])}); }
        }
      }
      raw.axes.push({
        id: id || `axis_${raw.axes.length + 1}`,
        name,
        unit,
        minPos,
        maxPos,
        cmdHome: c3,
        cmdMoveTarget: c4,
        fbPos: c5,
        fbHomed: c6,
        positions,
      });
    } else if (/^(相机|camera|cam)$/i.test(typeRaw)) {
      raw.cameras.push({
        id: id || `cam_${raw.cameras.length + 1}`,
        name,
        model: c3 || '工业相机',
        interface: c4 || 'GigE',
        address: c5 || '192.168.1.101',
        triggerMode: /soft|软/i.test(c6) ? 'software' : 'hardware',
        exposureUs: Number.isFinite(Number(extra)) && Number(extra) > 0 ? Number(extra) : 8000,
      });
    } else if (/^(光源|light|led)$/i.test(typeRaw)) {
      raw.lights.push({
        id: id || `light_${raw.lights.length + 1}`,
        name,
        channel: c3 || `CH${raw.lights.length + 1}`,
        controller: c4 || 'COM1',
        brightness: Number.isFinite(Number(c5)) ? Number(c5) : 160,
        mode: /strobe|频闪/i.test(c6) ? 'strobe' : 'continuous',
      });
    } else {
      warnings.push(`第 ${i + 1} 行类型「${cols[0]}」未识别，已跳过`);
    }
  }

  const spec = normalizeMachineSpec(raw);
  if (!spec) {
    return {ok: false, machineSpec: null, warnings, error: '未解析到有效的 PLC / 相机 / 气缸 / 电缸条目'};
  }
  return {
    ok: true,
    machineSpec: spec,
    warnings: [...warnings, ...lintMachineSpec(spec).map(x => x.message)],
    summary: `已导入：${spec.cameras.length} 台相机 · ${spec.lights.length} 路光源 · ${spec.cylinders.length} 组气缸 · ${spec.axes.length} 根电缸/轴`,
  };
}

/**
 * Built-in standard visual-inspection station hardware preset for offline commissioning
 * and demo verification (1 camera, 2 light channels, 4 cylinders, 2 electric cylinders/axes).
 */
export function createDemoIntegratedStationSpec(stationName = '视觉检测一体机') {
  return normalizeMachineSpec({
    schema: MACHINE_SPEC_SCHEMA,
    deploymentMode: 'integrated_station',
    plc: {
      enabled: true,
      protocol: 'modbus_tcp',
      host: '192.168.1.10',
      port: 502,
      pollMs: 100,
      signals: {
        homeCmd: 'M100',
        homedFb: 'X10',
        startCmd: 'M101',
        stopCmd: 'M102',
        resetCmd: 'M103',
        estopFb: 'X00',
        doorOpenFb: 'X01',
      },
    },
    cameras: [
      {id: 'cam_top', name: `${stationName} · 顶视主相机`, model: 'MV-CS050-10GM (5MP)', interface: 'GigE', address: '192.168.1.101', triggerMode: 'hardware', exposureUs: 6500},
    ],
    lights: [
      {id: 'light_ring', name: '高角度环形光', channel: 'CH1', controller: 'OPT-DPA1024 (COM3)', brightness: 185, mode: 'strobe', enabled: true},
      {id: 'light_coax', name: '同轴背光', channel: 'CH2', controller: 'OPT-DPA1024 (COM3)', brightness: 110, mode: 'continuous', enabled: true},
    ],
    cylinders: [
      {
        id: 'cyl_stopper',
        name: '进料阻挡气缸',
        type: 'double_acting',
        extendLabel: '升起阻挡',
        retractLabel: '降下放行',
        cmdExtend: 'Y10',
        cmdRetract: 'Y11',
        fbExtended: 'X20',
        fbRetracted: 'X21',
        timeoutMs: 2500,
      },
      {
        id: 'cyl_clamp',
        name: '治具定位夹紧气缸',
        type: 'double_acting',
        extendLabel: '夹紧',
        retractLabel: '松开',
        cmdExtend: 'Y12',
        cmdRetract: 'Y13',
        fbExtended: 'X22',
        fbRetracted: 'X23',
        timeoutMs: 2500,
      },
      {
        id: 'cyl_press',
        name: '上压平整气缸',
        type: 'double_acting',
        extendLabel: '下压',
        retractLabel: '抬起',
        cmdExtend: 'Y14',
        cmdRetract: 'Y15',
        fbExtended: 'X24',
        fbRetracted: 'X25',
        timeoutMs: 3000,
        interlockRule: {
          description: '下压前「治具定位夹紧气缸」必须处于夹紧到位状态',
          requiresCylinderId: 'cyl_clamp',
          requiresState: 'extended',
        },
      },
      {
        id: 'cyl_reject',
        name: 'NG 气动吹气电磁阀',
        type: 'single_acting',
        extendLabel: '吹气剔除',
        retractLabel: '关闭气阀',
        cmdExtend: 'Y16',
        cmdRetract: '',
        fbExtended: 'X26',
        fbRetracted: '',
        timeoutMs: 1500,
      },
    ],
    axes: [
      {
        id: 'axis_x',
        name: 'X 轴载台电缸',
        unit: 'mm',
        minPos: 0,
        maxPos: 260,
        defaultStep: 1,
        cmdEnable: 'M200',
        cmdHome: 'M201',
        cmdJogNeg: 'M202',
        cmdJogPos: 'M203',
        cmdMoveTarget: 'D200',
        fbEnabled: 'M210',
        fbHomed: 'M211',
        fbPos: 'D210',
        fbLimitNeg: 'X30',
        fbLimitPos: 'X31',
        fbFault: 'M215',
        positions: [
          {id: 'pos_load', name: '上料位', value: 0.0},
          {id: 'pos_cam', name: '视觉拍照位', value: 125.5},
          {id: 'pos_unload', name: '下料位', value: 240.0},
        ],
        interlockRule: {
          description: 'X 轴移动前「上压平整气缸」必须抬起到位',
          requiresCylinderId: 'cyl_press',
          requiresState: 'retracted',
        },
      },
      {
        id: 'axis_z',
        name: 'Z 轴对焦电缸',
        unit: 'mm',
        minPos: 0,
        maxPos: 80,
        defaultStep: 0.5,
        cmdEnable: 'M220',
        cmdHome: 'M221',
        cmdJogNeg: 'M222',
        cmdJogPos: 'M223',
        cmdMoveTarget: 'D220',
        fbEnabled: 'M230',
        fbHomed: 'M231',
        fbPos: 'D230',
        fbLimitNeg: 'X32',
        fbLimitPos: 'X33',
        fbFault: 'M235',
        positions: [
          {id: 'pos_safe', name: '安全高位', value: 10.0},
          {id: 'pos_focus', name: '标准对焦位', value: 42.0},
          {id: 'pos_macro', name: '高倍微距位', value: 65.0},
        ],
      },
    ],
  });
}

/**
 * Deterministic PLC / Hardware State & Feedback Controller.
 * Keeps UI button colors strictly bound to PLC feedback (`fbExtended`/`fbRetracted`/`fbPos`)
 * rather than optimistic click coloring, enforces safety interlocks, and supports
 * realistic commissioning simulation before real PLC bus connection.
 */
export class MachineController {
  constructor(spec, {onChange = null, simulatedLatencyMs = 260} = {}) {
    this.spec = normalizeMachineSpec(spec);
    this.onChange = onChange;
    this.simulatedLatencyMs = simulatedLatencyMs;
    this._timers = new Set();
    this.resetFromSpec(this.spec);
  }

  resetFromSpec(spec) {
    this.destroy();
    this.spec = normalizeMachineSpec(spec);
    this.plc = {
      connected: Boolean(this.spec?.plc?.enabled),
      homed: false,
      homing: false,
      estop: false,
      doorOpen: false,
      simulateCylinderTimeout: false,
    };
    this.cameras = new Map();
    for (const c of arr(this.spec?.cameras)) {
      this.cameras.set(c.id, {
        connected: true,
        fps: 24.0,
        droppedFrames: 0,
        exposureUs: c.exposureUs,
        lastTriggerAt: null,
      });
    }
    this.lights = new Map();
    for (const l of arr(this.spec?.lights)) {
      this.lights.set(l.id, {
        enabled: l.enabled,
        brightness: l.brightness,
      });
    }
    this.cylinders = new Map();
    for (const c of arr(this.spec?.cylinders)) {
      this.cylinders.set(c.id, {
        fbExtended: false,
        fbRetracted: c.type === 'double_acting', // starts retracted by default
        moving: null, // 'extending' | 'retracting' | null
        fault: null, // 'TIMEOUT' | 'SENSOR_CONFLICT' | null
      });
    }
    this.axes = new Map();
    for (const a of arr(this.spec?.axes)) {
      const startPos = a.positions?.[0]?.value ?? a.minPos;
      this.axes.set(a.id, {
        enabled: true,
        homed: false,
        moving: false,
        position: startPos,
        targetPosition: startPos,
        limitNeg: startPos <= a.minPos,
        limitPos: startPos >= a.maxPos,
        fault: null,
        step: a.defaultStep || 1,
      });
    }
  }

  _emit() {
    this.onChange?.();
  }

  _defer(fn, ms) {
    if (ms <= 0) { fn(); return; }
    const id = setTimeout(() => {
      this._timers.delete(id);
      fn();
    }, ms);
    this._timers.add(id);
  }

  hasHardware() {
    return hasMachineHardware(this.spec);
  }

  requiresHoming() {
    return Boolean(this.spec?.plc?.enabled && (this.spec.plc.signals?.homedFb || arr(this.spec.axes).length > 0));
  }

  safetySummary(machineState) {
    if (!this.hasHardware()) return {manualAllowed: false, autoAllowed: true, blockers: []};
    const blockers = [];
    if (this.spec.plc?.enabled && !this.plc.connected) blockers.push('PLC 通信断线');
    if (this.plc.estop) blockers.push('急停按钮已拍下');
    if (this.plc.doorOpen) blockers.push('安全门未关闭');
    const isAuto = machineState === 'AUTO_RUN';
    const manualBlockers = [...blockers];
    if (isAuto) manualBlockers.unshift('自动运行态锁定全部手动机构');
    const autoBlockers = [...blockers];
    if (this.requiresHoming() && !this.plc.homed) autoBlockers.push('设备未初始化回原点');
    return {
      manualAllowed: manualBlockers.length === 0,
      autoAllowed: autoBlockers.length === 0,
      manualBlockers,
      autoBlockers,
      blockers,
    };
  }

  checkInterlock(rule) {
    if (!rule) return {ok: true, reason: ''};
    if (rule.requiresCylinderId) {
      const st = this.cylinders.get(rule.requiresCylinderId);
      if (!st) return {ok: true, reason: ''};
      const satisfied = rule.requiresState === 'extended'
        ? (st.fbExtended && !st.fbRetracted && !st.moving && !st.fault)
        : (st.fbRetracted && !st.fbExtended && !st.moving && !st.fault);
      if (!satisfied) return {ok: false, reason: rule.description || '前置气缸互锁未满足'};
    }
    if (rule.requiresAxisId) {
      const ast = this.axes.get(rule.requiresAxisId);
      if (!ast) return {ok: true, reason: ''};
      if (ast.moving || ast.fault) return {ok: false, reason: rule.description || '前置轴未就绪'};
      if (rule.minPos != null && ast.position < rule.minPos) return {ok: false, reason: rule.description || '前置轴位置不足'};
      if (rule.maxPos != null && ast.position > rule.maxPos) return {ok: false, reason: rule.description || '前置轴超出安全位'};
    }
    return {ok: true, reason: ''};
  }

  cylinderStatus(cylId) {
    const st = this.cylinders.get(cylId);
    const def = arr(this.spec?.cylinders).find(c => c.id === cylId);
    if (!st || !def) return {code: 'UNKNOWN', label: '未知', tone: 'neutral'};
    if (st.fault === 'TIMEOUT') return {code: 'FAULT_TIMEOUT', label: '到位超时', tone: 'fault'};
    if (st.fbExtended && st.fbRetracted) return {code: 'FAULT_CONFLICT', label: '双磁簧冲突', tone: 'fault'};
    if (st.moving === 'extending') return {code: 'MOVING_EXT', label: `正在${def.extendLabel}`, tone: 'moving'};
    if (st.moving === 'retracting') return {code: 'MOVING_RET', label: `正在${def.retractLabel}`, tone: 'moving'};
    if (st.fbExtended) return {code: 'EXTENDED', label: `${def.extendLabel}到位`, tone: 'active'};
    if (st.fbRetracted) return {code: 'RETRACTED', label: `${def.retractLabel}到位`, tone: 'idle'};
    return {code: 'MID', label: def.type === 'single_acting' ? '已关闭' : '中间态', tone: 'idle'};
  }

  commandCylinder(cylId, action, machineState) {
    const safety = this.safetySummary(machineState);
    if (!safety.manualAllowed) return {ok: false, reason: safety.manualBlockers[0]};
    const def = arr(this.spec?.cylinders).find(c => c.id === cylId);
    const st = this.cylinders.get(cylId);
    if (!def || !st) return {ok: false, reason: '气缸不存在'};
    if (action === 'extend' && def.interlockRule) {
      const il = this.checkInterlock(def.interlockRule);
      if (!il.ok) return {ok: false, reason: `互锁拦截：${il.reason}`};
    }
    st.fault = null;
    st.moving = action === 'extend' ? 'extending' : 'retracting';
    st.fbExtended = false;
    st.fbRetracted = false;
    this._emit();

    this._defer(() => {
      if (this.plc.simulateCylinderTimeout) {
        st.moving = null;
        st.fault = 'TIMEOUT';
        this._emit();
        return;
      }
      st.moving = null;
      if (action === 'extend') {
        st.fbExtended = true;
        st.fbRetracted = false;
      } else {
        st.fbExtended = false;
        st.fbRetracted = def.type === 'double_acting';
      }
      this._emit();
    }, this.simulatedLatencyMs);

    return {ok: true};
  }

  commandAxisEnable(axisId, enabled, machineState) {
    const safety = this.safetySummary(machineState);
    if (!safety.manualAllowed) return {ok: false, reason: safety.manualBlockers[0]};
    const st = this.axes.get(axisId);
    if (!st) return {ok: false, reason: '轴不存在'};
    st.enabled = Boolean(enabled);
    if (!st.enabled) st.moving = false;
    this._emit();
    return {ok: true};
  }

  commandAxisHome(axisId, machineState) {
    const safety = this.safetySummary(machineState);
    if (!safety.manualAllowed) return {ok: false, reason: safety.manualBlockers[0]};
    const def = arr(this.spec?.axes).find(a => a.id === axisId);
    const st = this.axes.get(axisId);
    if (!def || !st) return {ok: false, reason: '轴不存在'};
    if (!st.enabled) return {ok: false, reason: '请先开启伺服使能'};
    const il = this.checkInterlock(def.interlockRule);
    if (!il.ok) return {ok: false, reason: `互锁拦截：${il.reason}`};

    st.fault = null;
    st.moving = true;
    st.targetPosition = def.minPos;
    this._emit();
    this._defer(() => {
      st.moving = false;
      st.homed = true;
      st.position = def.minPos;
      st.limitNeg = true;
      st.limitPos = false;
      if (arr(this.spec?.axes).every(a => this.axes.get(a.id)?.homed)) {
        this.plc.homed = true;
      }
      this._emit();
    }, this.simulatedLatencyMs);
    return {ok: true};
  }

  commandAxisMove(axisId, targetPos, machineState) {
    const safety = this.safetySummary(machineState);
    if (!safety.manualAllowed) return {ok: false, reason: safety.manualBlockers[0]};
    const def = arr(this.spec?.axes).find(a => a.id === axisId);
    const st = this.axes.get(axisId);
    if (!def || !st) return {ok: false, reason: '轴不存在'};
    if (!st.enabled) return {ok: false, reason: '请先开启伺服使能'};
    const il = this.checkInterlock(def.interlockRule);
    if (!il.ok) return {ok: false, reason: `互锁拦截：${il.reason}`};

    const clamped = Number(Math.max(def.minPos, Math.min(def.maxPos, targetPos)).toFixed(2));
    st.fault = null;
    st.moving = true;
    st.targetPosition = clamped;
    this._emit();
    this._defer(() => {
      st.moving = false;
      st.position = clamped;
      st.limitNeg = clamped <= def.minPos;
      st.limitPos = clamped >= def.maxPos;
      this._emit();
    }, this.simulatedLatencyMs);
    return {ok: true};
  }

  commandInitializeMachine(machineState) {
    if (machineState === 'AUTO_RUN') return {ok: false, reason: '自动运行中禁止初始化，请先停止运行'};
    if (this.spec?.plc?.enabled && !this.plc.connected) return {ok: false, reason: 'PLC 未连接，无法初始化'};
    if (this.plc.estop) return {ok: false, reason: '急停已拍下，请先旋开急停并复位'};
    if (this.plc.doorOpen) return {ok: false, reason: '安全门未关闭，禁止整机回原点'};

    this.plc.homing = true;
    for (const c of arr(this.spec?.cylinders)) {
      const st = this.cylinders.get(c.id);
      if (st) { st.fault = null; st.moving = 'retracting'; st.fbExtended = false; st.fbRetracted = false; }
    }
    for (const a of arr(this.spec?.axes)) {
      const st = this.axes.get(a.id);
      if (st) { st.fault = null; st.enabled = true; st.moving = true; st.targetPosition = a.minPos; }
    }
    this._emit();

    this._defer(() => {
      this.plc.homing = false;
      this.plc.homed = true;
      for (const c of arr(this.spec?.cylinders)) {
        const st = this.cylinders.get(c.id);
        if (st) { st.moving = null; st.fbExtended = false; st.fbRetracted = c.type === 'double_acting'; }
      }
      for (const a of arr(this.spec?.axes)) {
        const st = this.axes.get(a.id);
        if (st) { st.moving = false; st.homed = true; st.position = a.minPos; st.limitNeg = true; st.limitPos = false; }
      }
      this._emit();
    }, this.simulatedLatencyMs);
    return {ok: true};
  }

  resetHardwareFaults() {
    for (const st of this.cylinders.values()) {
      st.fault = null;
      st.moving = null;
    }
    for (const st of this.axes.values()) {
      st.fault = null;
      st.moving = false;
    }
    this._emit();
  }

  destroy() {
    for (const id of this._timers) clearTimeout(id);
    this._timers.clear();
  }
}
