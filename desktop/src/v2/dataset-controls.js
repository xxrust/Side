import {sampleCategories, sampleLabel} from './dataset-actions.js';
import {LIGHT_TYPES, normalizeHardwareCatalog} from '../hardware-catalog.js';
import {parseAcquisitionImportPaths} from '../acquisition-path-parser.js';

const LIGHT_TYPE_LABELS = Object.freeze({
  ring: '环形光',
  coaxial: '同轴光',
  bar: '条形光',
  dome: '穹顶光',
  backlight: '背光',
  line: '线光',
  spot: '点光',
  other: '其他',
});

const DELIVERY_CARRIERS = Object.freeze([
  ['standalone_machine', '产线整机'],
  ['embedded_module', '嵌入式模组'],
  ['lab_bench', '实验室台架'],
]);

const CAPTURE_MODE_OPTIONS = Object.freeze([
  ['factory_prod', '产线量产'],
  ['factory_pilot', '产线试产'],
  ['lab_bench', '实验室台架'],
  ['sim', '仿真模拟'],
]);

const SPLIT_OPTIONS = Object.freeze([
  ['dev', '开发集 (dev)'],
  ['holdout_acceptance', '保留验收集'],
  ['field_feedback', '现场回流'],
]);

function el(tag, text, className = '') {
  const x = document.createElement(tag);
  if (text != null) x.textContent = text;
  if (className) x.className = className;
  return x;
}

function button(text, action, className = '', attrs = {}) {
  const b = el('button', text, className);
  b.type = 'button';
  for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
  b.onclick = action;
  return b;
}

function makeField(labelText, inputEl, className = '') {
  const wrap = el('label', null, 'v2-imp-field' + (className ? ' ' + className : ''));
  wrap.append(el('span', labelText), inputEl);
  return wrap;
}

function textInput(field, value = '', placeholder = '', type = 'text') {
  const input = document.createElement('input');
  input.type = type;
  input.setAttribute('data-field', field);
  input.value = value ?? '';
  if (placeholder) input.placeholder = placeholder;
  if (type === 'number') input.step = 'any';
  return input;
}

function selectInput(field, options, value = '') {
  const sel = document.createElement('select');
  sel.setAttribute('data-field', field);
  for (const [optVal, optLabel] of options) {
    const o = document.createElement('option');
    o.value = optVal;
    o.textContent = optLabel;
    sel.append(o);
  }
  sel.value = value ?? options[0]?.[0] ?? '';
  return sel;
}

function showModalSafe(dialog) {
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function closeModalSafe(dialog) {
  if (typeof dialog.close === 'function') {
    if (dialog.open) dialog.close();
  } else {
    dialog.removeAttribute('open');
  }
}

export function mountDatasetControls(store, stage) {
  const data = store.dataset;
  const dialog = el('dialog');
  const bar = el('aside');
  dialog.className = 'v2-dataset-dialog v2-import-dialog';
  dialog.setAttribute('aria-label', '图像源导入预览');
  document.body.append(dialog);
  bar.className = 'v2-dataset-labelbar';
  stage.canvasWrap.append(bar);
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'dblclick']) {
    bar.addEventListener(type, e => e.stopPropagation());
  }
  const handle = fn => {
    try {
      fn();
      if (data.mode) stage.root.focus();
    } catch (e) {
      store.emitChange('toast', {level: 'error', text: e.message});
    }
  };

  data.preview = plan => new Promise(resolve => {
    const project = store.project;
    const choices = sampleCategories(project);
    const catalog = normalizeHardwareCatalog(project.data.hardwareCatalog);
    const profiles = Array.isArray(project.data.acquisitionProfiles) ? project.data.acquisitionProfiles : [];
    const rootName = (plan.directory || '').split(/[\\/]/).filter(Boolean).at(-1) || '目录';

    const parsed = parseAcquisitionImportPaths({
      files: plan.files,
      rootDirectory: plan.directory || '',
      existingProfiles: profiles,
      hardwareCatalog: catalog,
    });

    const finish = value => {
      closeModalSafe(dialog);
      resolve(value);
    };
    dialog.oncancel = e => {
      e.preventDefault();
      finish(null);
    };

    // ── Header with zero-blocking Draft Quick Import ──
    const head = el('div', null, 'v2-imp-head');
    const titleWrap = el('div', null, 'v2-imp-head-left');
    titleWrap.append(
      el('h3', '导入 ' + rootName),
      el('p', `${plan.files.length} 张待导入 · 同路径跳过 ${plan.duplicates} 张`, 'v2-imp-sub'),
    );
    const draftBtn = button('草稿快速导入', () => {
      finish({
        mapping: new Map(check.checked ? rows.map(r => [r.group, r.field.value.trim()]) : []),
        acquisition: {
          draftOnly: true,
          defaultSplit: 'dev',
          captureMode: parsed.defaults.captureMode,
          deliveryForm: parsed.defaults.deliveryForm,
          location: parsed.defaults.location,
          machineModel: parsed.defaults.machineModel,
          hostMachine: parsed.defaults.hostMachine,
          visionModule: parsed.defaults.visionModule,
          labRig: parsed.defaults.labRig,
          workpiece: parsed.defaults.workpiece,
          experimentId: parsed.defaults.experimentId,
          cameraId: parsed.defaults.cameraId,
          exposureUs: parsed.defaults.exposureUs,
          gainDb: parsed.defaults.gainDb,
          lights: (parsed.defaults.activeLights || []).map(l => ({...l, fromParsed: true})),
          parsed,
        },
      });
    }, 'v2-imp-btn-draft', {'data-action': 'draft-import', title: '零阻断直接导入开发集，保留自动解析的词元与分组'});
    head.append(titleWrap, draftBtn);

    // ── Auto-Parse Summary Strip ──
    const summaryStrip = el('div', null, 'v2-imp-summary');
    const templateLabel = parsed.templateUsed === 'factory'
      ? '产线路径解析'
      : parsed.templateUsed === 'lab'
        ? '实验室路径解析'
        : '短目录安全降级';
    summaryStrip.append(el('span', templateLabel, 'v2-imp-pill is-info'));
    if (parsed.summary.categories.length) {
      summaryStrip.append(el('span', '分类：' + parsed.summary.categories.join(' / '), 'v2-imp-pill'));
    }
    if (parsed.summary.detectedTokens.length) {
      summaryStrip.append(el('span', '词元：' + parsed.summary.detectedTokens.slice(0, 8).join(' · '), 'v2-imp-pill'));
    }
    summaryStrip.append(el(
      'span',
      `同工件多条件组：${parsed.summary.multiConditionGroupCount} 组`,
      'v2-imp-pill' + (parsed.summary.multiConditionGroupCount > 0 ? ' is-accent' : ''),
    ));
    const hintPill = el('span', '', 'v2-imp-pill is-warn');
    summaryStrip.append(hintPill);

    // ── Section 1: Category Mapping (100% preserves existing logic) ──
    const classCard = el('section', null, 'v2-imp-card');
    const classHead = el('div', null, 'v2-imp-card-head');
    const check = el('input');
    check.type = 'checkbox';
    check.setAttribute('data-field', 'classifyByDir');
    const checkLabel = el('label', null, 'v2-imp-inline-check');
    checkLabel.append(check, ' 按目录名分类');
    classHead.append(checkLabel);

    const rows = [];
    const list = el('div', null, 'v2-import-mapping');
    const suggestions = el('datalist');
    suggestions.id = 'v2-label-choices';
    for (const c of choices) {
      const o = el('option');
      o.value = c.name;
      suggestions.append(o);
    }
    for (const [group, count] of plan.groups) {
      const row = el('label');
      const field = el('input');
      const state = el('small');
      field.value = group.normalize('NFC');
      field.disabled = true;
      field.placeholder = '留空只导图';
      field.setAttribute('list', suggestions.id);
      field.maxLength = 160;
      const refresh = () => {
        state.textContent = !check.checked || !field.value.trim()
          ? '只导图'
          : choices.some(c => c.name.normalize('NFC') === field.value.trim().normalize('NFC') || c.id === field.value.trim())
            ? '已有类别'
            : '新建类别';
      };
      field.oninput = refresh;
      refresh();
      row.append(el('span', `${group} · ${count} 张`), field, state);
      list.append(row);
      rows.push({group, field, refresh});
    }
    check.onchange = () => {
      for (const r of rows) {
        r.field.disabled = !check.checked;
        r.refresh();
      }
    };
    if (rows.some(r => r.group !== rootName)) {
      const useRoot = button(`统一用「${rootName}」分类`, () => {
        check.checked = true;
        for (const r of rows) {
          r.field.disabled = false;
          r.field.value = rootName;
          r.refresh();
        }
      }, 'v2-imp-btn-ghost');
      classHead.append(useRoot);
    }
    classCard.append(classHead, list, suggestions);

    // ── Section 2: Layered Acquisition Tag Review ──
    const acqCard = el('section', null, 'v2-imp-card');
    const acqTitle = el('div', null, 'v2-imp-card-head');
    acqTitle.append(el('strong', '分层采集标签核对'));
    acqCard.append(acqTitle);

    // 2.1 Delivery carrier segmented buttons + captureMode + split
    let currentDeliveryForm = parsed.defaults.deliveryForm || 'standalone_machine';
    const topBar = el('div', null, 'v2-imp-top-controls');
    const carrierTabs = el('div', null, 'v2-imp-seg');
    const carrierBtns = new Map();
    const captureModeSelect = selectInput('captureMode', CAPTURE_MODE_OPTIONS, parsed.defaults.captureMode || 'factory_pilot');
    const splitSelect = selectInput('defaultSplit', SPLIT_OPTIONS, 'dev');

    for (const [formKey, formLabel] of DELIVERY_CARRIERS) {
      const btn = button(formLabel, () => {
        setDeliveryForm(formKey, {syncCaptureMode: true});
      }, 'v2-imp-seg-btn', {'data-delivery-form': formKey});
      carrierBtns.set(formKey, btn);
      carrierTabs.append(btn);
    }
    topBar.append(carrierTabs, makeField('采集模式', captureModeSelect, 'is-compact'), makeField('默认分区', splitSelect, 'is-compact'));
    acqCard.append(topBar);

    // 2.2 L1 Profile select + Save/Update checkbox
    const profileRow = el('div', null, 'v2-imp-grid-2');
    const profileOptions = [
      ['', '-- 不复用 / 新建 L1 档案 --'],
      ...profiles.map(p => [p.id, `${p.name}${p.id === parsed.matchedProfileId ? ' (自动匹配)' : ''}`]),
    ];
    const profileSelect = selectInput('profileId', profileOptions, parsed.matchedProfileId || '');
    const saveProfileWrap = el('div', null, 'v2-imp-save-profile');
    const saveProfileCheck = el('input');
    saveProfileCheck.type = 'checkbox';
    saveProfileCheck.setAttribute('data-field', 'saveProfile');
    const saveProfileLabel = el('label', null, 'v2-imp-inline-check');
    saveProfileLabel.append(saveProfileCheck, ' 存为/更新采集档案');
    const profileNameInput = textInput('profileName', '', '档案名称（可选，留空自动命名）');
    profileNameInput.disabled = true;
    saveProfileCheck.onchange = () => {
      profileNameInput.disabled = !saveProfileCheck.checked;
      refreshHoldoutHint();
    };
    saveProfileWrap.append(saveProfileLabel, profileNameInput);
    profileRow.append(makeField('复用 L1 采集档案', profileSelect), saveProfileWrap);
    acqCard.append(profileRow);

    // 2.3 Carrier-specific dynamic panels
    const custStandalone = textInput('customer', parsed.defaults.location?.customer || '', '如 ACME / 立讯');
    const wsStandalone = textInput('workshop', parsed.defaults.location?.workshop || '', '如 A车间 / SMT');
    const lineStandalone = textInput('line', parsed.defaults.location?.line || '', '如 Line3');
    const machStandalone = textInput('machineId', parsed.defaults.location?.machineId || '', '如 AOI-03');
    const machModelStandalone = textInput('machineModel', parsed.defaults.machineModel || '', '整机型号（可选）');
    const standalonePanel = el('div', null, 'v2-imp-grid-3');
    standalonePanel.setAttribute('data-carrier-panel', 'standalone_machine');
    standalonePanel.append(
      makeField('厂家', custStandalone),
      makeField('车间', wsStandalone),
      makeField('产线', lineStandalone),
      makeField('机台号', machStandalone),
      makeField('整机型号', machModelStandalone),
    );

    const custEmb = textInput('embCustomer', parsed.defaults.location?.customer || '', '如 立讯');
    const wsEmb = textInput('embWorkshop', parsed.defaults.location?.workshop || '', '如 SMT车间');
    const lineEmb = textInput('embLine', parsed.defaults.location?.line || '', '如 Line2');
    const hostName = textInput('hostMachineName', parsed.defaults.hostMachine?.name || '', '如 贴片机02');
    const hostModel = textInput('hostMachineModel', parsed.defaults.hostMachine?.model || '', '宿主型号');
    const hostId = textInput('hostMachineId', parsed.defaults.hostMachine?.machineId || '', '宿主编号');
    const modModel = textInput('visionModuleModel', parsed.defaults.visionModule?.moduleModel || '', '如 VM200');
    const modSn = textInput('visionModuleSn', parsed.defaults.visionModule?.moduleSn || '', '模组 SN');
    const modMount = textInput('visionModuleMount', parsed.defaults.visionModule?.mountPosition || '', '安装位');
    const embeddedPanel = el('div', null, 'v2-imp-grid-3');
    embeddedPanel.setAttribute('data-carrier-panel', 'embedded_module');
    embeddedPanel.append(
      makeField('厂家', custEmb),
      makeField('车间', wsEmb),
      makeField('产线', lineEmb),
      makeField('宿主设备名', hostName),
      makeField('宿主型号', hostModel),
      makeField('宿主编号', hostId),
      makeField('检测模组型号', modModel),
      makeField('模组序列号', modSn),
      makeField('安装位', modMount),
    );

    const labId = textInput('labId', parsed.defaults.labRig?.labId || '', '如 光学实验室A');
    const benchId = textInput('benchId', parsed.defaults.labRig?.benchId || '', '如 bench-2');
    const fixtureId = textInput('fixtureId', parsed.defaults.labRig?.fixtureId || '', '如 fixture-01');
    const labModModel = textInput('labModuleModel', parsed.defaults.labRig?.moduleModel || '', '测试模组型号');
    const expId = textInput('experimentId', parsed.defaults.experimentId || '', '如 exp-20261213');
    const labPanel = el('div', null, 'v2-imp-grid-3');
    labPanel.setAttribute('data-carrier-panel', 'lab_bench');
    labPanel.append(
      makeField('实验室', labId),
      makeField('台架编号', benchId),
      makeField('夹具编号', fixtureId),
      makeField('模组型号', labModModel),
      makeField('实验编号', expId),
    );

    acqCard.append(standalonePanel, embeddedPanel, labPanel);

    // 2.4 Camera slot + Workpiece SKU / Lot
    const camIdInput = textInput('cameraId', parsed.defaults.cameraId || 'cam-1', 'cam-1');
    const skuInput = textInput('productSku', parsed.defaults.workpiece?.productSku || '', '如 LID-200');
    const lotInput = textInput('lotId', parsed.defaults.workpiece?.lotId || '', '如 LOT202612');
    const stageInput = textInput('processStage', parsed.defaults.workpiece?.processStage || '', '如 焊接后（可选）');
    const wpRow = el('div', null, 'v2-imp-grid-4');
    wpRow.append(
      makeField('相机位', camIdInput),
      makeField('料号 SKU', skuInput),
      makeField('批次 Lot', lotInput),
      makeField('工序', stageInput),
    );
    acqCard.append(wpRow);

    // 2.5 Camera asset & optical params
    const camAssetOptions = [
      ['', '-- 新建 / 自定义相机 --'],
      ...catalog.cameras.map(c => [c.id, `${c.name} (${c.model})`]),
    ];
    const camAssetSelect = selectInput('cameraAssetId', camAssetOptions, parsed.defaults.suggestedCameraAssetId || '');
    const camModelInput = textInput('cameraModel', '', '如 MV-CS050-10GM');
    const lensModelInput = textInput('lensModel', '', '如 25mm 定焦');
    const expUsInput = textInput('exposureUs', parsed.defaults.exposureUs ?? '', '如 2500', 'number');
    const gainDbInput = textInput('gainDb', parsed.defaults.gainDb ?? '', '如 3', 'number');
    const umPerPxInput = textInput('umPerPx', '', '如 15', 'number');

    const applyCameraAsset = assetId => {
      const found = catalog.cameras.find(c => c.id === assetId);
      if (!found) return;
      camModelInput.value = found.model || '';
      lensModelInput.value = found.defaultLens?.model || '';
      if (found.calibration?.umPerPx) umPerPxInput.value = String(found.calibration.umPerPx);
    };
    if (camAssetSelect.value) applyCameraAsset(camAssetSelect.value);
    camAssetSelect.onchange = () => {
      applyCameraAsset(camAssetSelect.value);
      refreshHoldoutHint();
    };

    const opticsRow = el('div', null, 'v2-imp-grid-3');
    opticsRow.append(
      makeField('相机资源库', camAssetSelect),
      makeField('相机型号', camModelInput),
      makeField('镜头型号', lensModelInput),
      makeField('曝光 (us)', expUsInput),
      makeField('增益 (dB)', gainDbInput),
      makeField('像素当量 (um/px)', umPerPxInput),
    );
    acqCard.append(opticsRow);

    // 2.6 Multi-light rows (default 1 row expanded, + 添加光源 for multi-light)
    const lightHeader = el('div', null, 'v2-imp-subhead');
    lightHeader.append(el('span', '光源配置（默认展开 1 路，支持多路组合）'));
    const lightsWrap = el('div', null, 'v2-imp-lights');
    const lightRows = [];

    const lightAssetOptions = [
      ['', '-- 新建光源 --'],
      ...catalog.lights.map(l => [l.id, `${l.name} (${l.model})`]),
    ];

    function syncRemoveButtons() {
      for (const lr of lightRows) {
        lr.removeBtn.hidden = lightRows.length <= 1;
      }
    }

    function addLightRow(initial = {}, {fromParsed = false} = {}) {
      const rowEl = el('div', null, 'v2-imp-light-row');
      let touched = fromParsed;

      const assetSel = selectInput('lightAssetId', lightAssetOptions, initial.lightAssetId || '');
      assetSel.removeAttribute('data-field');
      assetSel.setAttribute('data-light-field', 'lightAssetId');

      const modelIn = document.createElement('input');
      modelIn.setAttribute('data-light-field', 'model');
      modelIn.placeholder = '光源型号';
      modelIn.value = initial.model || '';

      const typeSel = document.createElement('select');
      typeSel.setAttribute('data-light-field', 'type');
      for (const t of LIGHT_TYPES) {
        const o = document.createElement('option');
        o.value = t;
        o.textContent = LIGHT_TYPE_LABELS[t] || t;
        typeSel.append(o);
      }
      typeSel.value = initial.type && LIGHT_TYPES.includes(initial.type) ? initial.type : 'ring';

      const colorIn = document.createElement('input');
      colorIn.setAttribute('data-light-field', 'colorOrNm');
      colorIn.placeholder = '颜色/波长';
      colorIn.value = initial.colorOrNm || '';

      const angleIn = document.createElement('input');
      angleIn.type = 'number';
      angleIn.step = 'any';
      angleIn.setAttribute('data-light-field', 'angleDeg');
      angleIn.placeholder = '角度°';
      angleIn.value = initial.angleDeg ?? '';

      const intensityIn = document.createElement('input');
      intensityIn.type = 'number';
      intensityIn.step = 'any';
      intensityIn.setAttribute('data-light-field', 'intensity');
      intensityIn.placeholder = '亮度';
      intensityIn.value = initial.intensity ?? initial.defaultIntensity ?? '';

      const polCheck = document.createElement('input');
      polCheck.type = 'checkbox';
      polCheck.setAttribute('data-light-field', 'polarizer');
      polCheck.checked = Boolean(initial.polarizer);
      const polWrap = el('label', null, 'v2-imp-inline-check');
      polWrap.append(polCheck, ' 偏振');

      const markTouched = () => {
        touched = true;
        refreshHoldoutHint();
      };
      for (const ctrl of [modelIn, typeSel, colorIn, angleIn, intensityIn, polCheck]) {
        ctrl.addEventListener('input', markTouched);
        ctrl.addEventListener('change', markTouched);
      }

      const applyAsset = id => {
        const found = catalog.lights.find(l => l.id === id);
        if (!found) return;
        touched = true;
        modelIn.value = found.model || '';
        typeSel.value = found.type || 'other';
        colorIn.value = found.colorOrNm || '';
        if (found.defaultAngleDeg != null) angleIn.value = String(found.defaultAngleDeg);
        polCheck.checked = Boolean(found.polarizer);
      };
      if (assetSel.value && !initial.model) applyAsset(assetSel.value);
      assetSel.onchange = () => {
        applyAsset(assetSel.value);
        markTouched();
      };

      const entry = {
        rowEl,
        read: () => ({
          lightId: initial.lightId || undefined,
          lightAssetId: assetSel.value || undefined,
          model: modelIn.value.trim() || undefined,
          type: typeSel.value,
          colorOrNm: colorIn.value.trim() || undefined,
          angleDeg: angleIn.value === '' ? undefined : Number(angleIn.value),
          intensity: intensityIn.value === '' ? undefined : Number(intensityIn.value),
          polarizer: polCheck.checked ? true : undefined,
          touched,
          fromParsed,
        }),
        removeBtn: null,
      };
      const removeBtn = button('×', () => {
        const i = lightRows.indexOf(entry);
        if (i >= 0 && lightRows.length > 1) {
          lightRows.splice(i, 1);
          rowEl.remove();
          syncRemoveButtons();
          refreshHoldoutHint();
        }
      }, 'v2-imp-light-remove', {'data-action': 'remove-light', 'aria-label': '移除光源'});
      entry.removeBtn = removeBtn;

      rowEl.append(assetSel, modelIn, typeSel, colorIn, angleIn, intensityIn, polWrap, removeBtn);
      lightsWrap.append(rowEl);
      lightRows.push(entry);
      syncRemoveButtons();
    }

    const addLightBtn = button('+ 添加光源', () => addLightRow({}, {fromParsed: false}), 'v2-imp-btn-ghost', {'data-action': 'add-light'});
    lightHeader.append(addLightBtn);
    acqCard.append(lightHeader, lightsWrap);

    const initialLights = parsed.defaults.activeLights || [];
    if (initialLights.length) {
      for (const l of initialLights) addLightRow(l, {fromParsed: true});
    } else {
      addLightRow({}, {fromParsed: false});
    }

    // Helper: set active carrier & dynamically toggle panels
    function setDeliveryForm(formKey, {syncCaptureMode = false} = {}) {
      currentDeliveryForm = formKey;
      for (const [k, btn] of carrierBtns) {
        const active = k === formKey;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      standalonePanel.hidden = formKey !== 'standalone_machine';
      embeddedPanel.hidden = formKey !== 'embedded_module';
      labPanel.hidden = formKey !== 'lab_bench';
      if (syncCaptureMode) {
        if (formKey === 'lab_bench') captureModeSelect.value = 'lab_bench';
        else if (captureModeSelect.value === 'lab_bench') captureModeSelect.value = 'factory_prod';
      }
      refreshHoldoutHint();
    }

    function applyProfileToForm(profileId) {
      const p = profiles.find(x => x.id === profileId);
      if (!p) {
        refreshHoldoutHint();
        return;
      }
      setDeliveryForm(p.deliveryForm || 'standalone_machine');
      captureModeSelect.value = p.captureMode || 'factory_prod';
      profileNameInput.value = p.name || '';
      if (p.deliveryForm === 'lab_bench') {
        labId.value = p.labRig?.labId || '';
        benchId.value = p.labRig?.benchId || '';
        fixtureId.value = p.labRig?.fixtureId || '';
        labModModel.value = p.labRig?.moduleModel || '';
      } else if (p.deliveryForm === 'embedded_module') {
        custEmb.value = p.location?.customer || '';
        wsEmb.value = p.location?.workshop || '';
        lineEmb.value = p.location?.line || '';
        hostName.value = p.hostMachine?.name || '';
        hostModel.value = p.hostMachine?.model || '';
        hostId.value = p.hostMachine?.machineId || '';
        modModel.value = p.visionModule?.moduleModel || '';
        modSn.value = p.visionModule?.moduleSn || '';
        modMount.value = p.visionModule?.mountPosition || '';
      } else {
        custStandalone.value = p.location?.customer || '';
        wsStandalone.value = p.location?.workshop || '';
        lineStandalone.value = p.location?.line || '';
        machStandalone.value = p.location?.machineId || '';
        machModelStandalone.value = p.machineModel || '';
      }
      const cam = p.cameras?.find(c => c.cameraId === camIdInput.value.trim()) || p.cameras?.[0];
      if (cam) {
        camIdInput.value = cam.cameraId || 'cam-1';
        camAssetSelect.value = cam.cameraAssetId || '';
        if (cam.cameraAssetId) applyCameraAsset(cam.cameraAssetId);
        if (cam.cameraModel) camModelInput.value = cam.cameraModel;
        if (cam.lensModel) lensModelInput.value = cam.lensModel;
        if (cam.umPerPx != null) umPerPxInput.value = String(cam.umPerPx);
        if (cam.defaultExposureUs != null && expUsInput.value === '') expUsInput.value = String(cam.defaultExposureUs);
        if (cam.defaultGainDb != null && gainDbInput.value === '') gainDbInput.value = String(cam.defaultGainDb);
        if (!initialLights.length && cam.lights?.length) {
          lightRows.length = 0;
          lightsWrap.replaceChildren();
          for (const l of cam.lights) addLightRow(l, {fromParsed: true});
        }
      }
      refreshHoldoutHint();
    }

    profileSelect.onchange = () => applyProfileToForm(profileSelect.value);

    function collectAcquisition() {
      const location = currentDeliveryForm === 'standalone_machine'
        ? {
          customer: custStandalone.value.trim(),
          workshop: wsStandalone.value.trim(),
          line: lineStandalone.value.trim(),
          machineId: machStandalone.value.trim(),
        }
        : currentDeliveryForm === 'embedded_module'
          ? {
            customer: custEmb.value.trim(),
            workshop: wsEmb.value.trim(),
            line: lineEmb.value.trim(),
            machineId: hostId.value.trim() || hostName.value.trim(),
          }
          : undefined;
      return {
        draftOnly: false,
        defaultSplit: splitSelect.value,
        captureMode: captureModeSelect.value,
        deliveryForm: currentDeliveryForm,
        profileId: profileSelect.value || null,
        profileName: profileNameInput.value.trim(),
        saveProfile: saveProfileCheck.checked,
        experimentId: expId.value.trim(),
        location,
        machineModel: currentDeliveryForm === 'standalone_machine' ? machModelStandalone.value.trim() : undefined,
        hostMachine: currentDeliveryForm === 'embedded_module'
          ? {name: hostName.value.trim(), model: hostModel.value.trim(), machineId: hostId.value.trim()}
          : undefined,
        visionModule: currentDeliveryForm === 'embedded_module'
          ? {moduleModel: modModel.value.trim(), moduleSn: modSn.value.trim(), mountPosition: modMount.value.trim()}
          : undefined,
        labRig: currentDeliveryForm === 'lab_bench'
          ? {labId: labId.value.trim(), benchId: benchId.value.trim(), fixtureId: fixtureId.value.trim(), moduleModel: labModModel.value.trim()}
          : undefined,
        workpiece: {
          productSku: skuInput.value.trim(),
          lotId: lotInput.value.trim(),
          processStage: stageInput.value.trim(),
        },
        cameraId: camIdInput.value.trim() || 'cam-1',
        cameraAsset: {
          id: camAssetSelect.value || undefined,
          model: camModelInput.value.trim() || undefined,
          lensModel: lensModelInput.value.trim() || undefined,
          umPerPx: umPerPxInput.value === '' ? undefined : Number(umPerPxInput.value),
          saveToCatalog: true,
        },
        exposureUs: expUsInput.value === '' ? undefined : Number(expUsInput.value),
        gainDb: gainDbInput.value === '' ? undefined : Number(gainDbInput.value),
        lights: lightRows.map(r => r.read()),
        parsed,
      };
    }

    function refreshHoldoutHint() {
      const acq = collectAcquisition();
      const missing = [];
      if (acq.captureMode === 'sim') missing.push('仿真样本不可用于保留验收');
      if (acq.deliveryForm === 'lab_bench') {
        const r = acq.labRig || {};
        if (!r.labId && !r.benchId && !r.fixtureId && !r.moduleModel) missing.push('实验室台架');
      } else if (acq.deliveryForm === 'embedded_module') {
        const l = acq.location || {}, h = acq.hostMachine || {}, vm = acq.visionModule || {};
        if (!l.customer && !l.workshop && !l.line && !l.machineId && !h.name && !h.machineId) missing.push('厂区/宿主设备');
        if (!vm.moduleModel && !vm.moduleSn) missing.push('检测模组');
      } else {
        const l = acq.location || {};
        if (!l.customer && !l.workshop && !l.line && !l.machineId) missing.push('厂家/车间/机台');
      }
      if (!acq.workpiece.productSku) missing.push('料号 SKU');
      if (!acq.workpiece.lotId) missing.push('批次 Lot');
      const hasProfile = Boolean(acq.profileId || acq.saveProfile);
      if (acq.deliveryForm === 'lab_bench' || !hasProfile) {
        if (!acq.cameraAsset.model && !acq.cameraAsset.id) missing.push('相机型号');
        if (!acq.lights.some(l => l.touched || l.fromParsed || l.model || l.lightAssetId || l.intensity != null)) missing.push('光源');
        if (!(Number.isFinite(acq.exposureUs) && acq.exposureUs > 0)) missing.push('曝光');
      }
      if (!missing.length) {
        hintPill.className = 'v2-imp-pill is-ok';
        hintPill.textContent = '保留验收关键字段已齐备';
      } else {
        hintPill.className = 'v2-imp-pill is-warn';
        hintPill.textContent = '保留验收待补：' + missing.join(' · ') + '（不阻断导入）';
      }
    }

    for (const ctrl of [
      captureModeSelect, splitSelect, custStandalone, wsStandalone, lineStandalone, machStandalone, machModelStandalone,
      custEmb, wsEmb, lineEmb, hostName, hostModel, hostId, modModel, modSn, modMount,
      labId, benchId, fixtureId, labModModel, expId, camIdInput, skuInput, lotInput, stageInput,
      camModelInput, lensModelInput, expUsInput, gainDbInput, umPerPxInput,
    ]) {
      ctrl.addEventListener('input', refreshHoldoutHint);
      ctrl.addEventListener('change', refreshHoldoutHint);
    }

    // Initialize carrier visibility & auto-matched profile
    setDeliveryForm(currentDeliveryForm);
    if (parsed.matchedProfileId) applyProfileToForm(parsed.matchedProfileId);
    else refreshHoldoutHint();

    // ── Footer actions ──
    const foot = el('footer', null, 'v2-imp-foot');
    foot.append(
      button('取消', () => finish(null), 'v2-imp-btn-ghost', {'data-action': 'cancel-import'}),
      button('确认导入', () => {
        finish({
          mapping: new Map(check.checked ? rows.map(r => [r.group, r.field.value.trim()]) : []),
          acquisition: collectAcquisition(),
        });
      }, 'v2-imp-btn-primary', {'data-action': 'confirm-import'}),
    );

    dialog.replaceChildren(head, summaryStrip, classCard, acqCard, foot);
    showModalSafe(dialog);
    check.focus();
  });

  data.pickBrowser = (folder, paths) => new Promise((resolve, reject) => {
    if (paths.length) {
      reject(Error('指定本机路径请使用桌面版'));
      return;
    }
    const input = el('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = 'image/*';
    if (folder) input.setAttribute('webkitdirectory', '');
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const files = [...input.files].map(file => {
        const parts = (file.webkitRelativePath || file.name).split('/');
        return {
          file,
          path: file.webkitRelativePath || file.name,
          relative: parts.slice(1).join('/') || file.name,
          group: folder ? (parts.length > 2 ? parts[1] : parts[0]) : '',
        };
      });
      resolve({files, directory: folder ? files[0]?.path.split('/')[0] : null});
    };
    input.click();
  });

  function draw() {
    bar.hidden = !data.mode;
    if (!data.mode) {
      bar.replaceChildren();
      return;
    }
    const image = store.activeImage();
    const choices = sampleCategories(store.project);
    const heading = data.mode.review ? '逐张复核' : '连续分类';
    bar.replaceChildren(
      el('strong', heading + ' · 剩余 ' + data.mode.remaining.size + ' 张'),
      el('span', image?.name + ' · ' + (sampleLabel(image, choices) || '待标注')),
    );
    const options = el('div');
    for (const [i, c] of choices.entries()) {
      options.append(button((i < 9 ? (i + 1) + ' ' : '') + c.name, () => handle(() => data.setAnswer(store.activeImage(), c.name))));
    }
    const field = el('input');
    field.placeholder = '输入新类别，回车标记';
    field.maxLength = 160;
    field.setAttribute('aria-label', '新类别');
    field.onkeydown = e => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        handle(() => data.setAnswer(store.activeImage(), field.value));
      }
    };
    bar.append(
      options,
      field,
      button('跳过 · S', () => handle(() => data.advance())),
      button('撤销 · Z', () => handle(() => data.undo())),
      button('结束 · Esc', () => data.close()),
    );
  }

  store.addEventListener('dataset-label-mode', () => {
    draw();
    if (store.projection === 'stage') stage.root.focus();
  });
  store.addEventListener('dataset-label-changed', draw);
  store.addEventListener('image-selected', draw);
  store.addEventListener('projection-changed', () => {
    if (store.projection !== 'stage') data.close();
  });

  // Capture keys only on the active canvas; typing in the terminal stays isolated.
  window.addEventListener('keydown', e => {
    if (!data.mode || e.isComposing || store.activity.pickerOpen || document.querySelector('dialog[open]')
      || !stage.root.contains(e.target)) return;
    if (e.target.tagName === 'INPUT' && e.key !== 'Escape') {
      if (e.key !== 'Enter') e.stopPropagation();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (!['escape', 's', 'z'].includes(key) && !/^[1-9]$/.test(key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    handle(() => {
      if (key === 'escape') data.close();
      else if (key === 's') data.advance();
      else if (key === 'z') data.undo();
      else {
        const c = sampleCategories(store.project)[Number(key) - 1];
        if (c) data.setAnswer(store.activeImage(), c.name);
      }
    });
  }, true);

  draw();
  return {dialog};
}
