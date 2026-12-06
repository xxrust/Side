import {
  allUnderstandingKinds,
  EPISTEMIC_STATES,
  DEFINITION_SCOPES,
  ONTOLOGY_TYPES,
  OBSERVABILITY_STATUSES,
} from '../project-understanding.js';

const REQUIRED_SECTIONS = ['objects', 'relations', 'quantities', 'defects', 'conditions', 'questions'];
const ALL_SECTIONS = Object.keys(allUnderstandingKinds);
const SOURCE_KINDS = ['human', 'document', 'agent', 'sim_spec'];

const clone = value => (value == null ? value : JSON.parse(JSON.stringify(value)));
const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = v => typeof v === 'string' && v.trim().length > 0;

const baseEntryProperties = {
  id: {type: 'string', description: '全本体唯一识别 ID，如 obj_glue / rel_inside / qty_radius'},
  name: {type: 'string', description: '简明名称'},
  description: {type: 'string', description: '用平实语言说明含义'},
  state: {type: 'string', enum: [...EPISTEMIC_STATES], description: 'known | assumed | unresolved | refuted'},
  sourceIds: {type: 'array', items: {type: 'string'}, description: '非空数组，引用 sources[].id'},
  definitionScope: {type: 'string', enum: [...DEFINITION_SCOPES]},
  ontologyType: {type: 'string', enum: [...ONTOLOGY_TYPES]},
  observability: {
    type: 'object',
    properties: {
      status: {type: 'string', enum: [...OBSERVABILITY_STATUSES]},
      visualProxy: {type: 'string'},
    },
    required: ['status'],
  },
};

const baseRequired = ['id', 'name', 'description', 'state', 'sourceIds'];

export const ONTOLOGY_SECTION_SCHEMAS = {
  goal: {type: 'string', description: '非空字符串：用平实语言说明整个项目的检测/量测目标'},
  sources: {
    type: 'array',
    description: '非空数组：人类说明、标注或文档来源，供各条目通过 sourceIds 引用',
    items: {
      type: 'object',
      properties: {
        id: {type: 'string', description: '唯一来源 ID，如 src-1'},
        kind: {type: 'string', enum: SOURCE_KINDS, description: 'human | document | agent | sim_spec'},
        ref: {type: 'string', description: '非空来源位置/标签，如 "对话第1轮" 或 "@roi:sample.bmp#1"'},
        text: {type: 'string', description: '非空来源原文或要点'},
      },
      required: ['id', 'kind', 'ref', 'text'],
    },
  },
  objects: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        ...baseEntryProperties,
        parentId: {type: 'string', description: '可选，所属父对象的 objects[].id'},
      },
      required: baseRequired,
    },
  },
  relations: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        ...baseEntryProperties,
        subjectId: {type: 'string', description: '主体对象 ID（必须引用 objects[].id）'},
        objectId: {type: 'string', description: '客体对象 ID（必须引用另一 objects[].id，不能等于 subjectId）'},
        predicate: {type: 'string', description: '非空关系含义，如 "位于内部"、"相邻"、"贴合"'},
        qualifiers: {type: 'object', description: '可选附加限定条件对象'},
      },
      required: [...baseRequired, 'subjectId', 'objectId', 'predicate'],
    },
  },
  quantities: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        ...baseEntryProperties,
        subjectIds: {type: 'array', items: {type: 'string'}, description: '非空数组，引用被量测的 objects[].id'},
        referenceIds: {type: 'array', items: {type: 'string'}, description: '可选数组，引用基准 objects[].id'},
        relationId: {type: 'string', description: '可选，关联的 relations[].id'},
        unit: {type: 'string', description: '非空单位字符串，如 "px"、"mm"、"deg"、"bool"'},
      },
      required: [...baseRequired, 'subjectIds', 'unit'],
    },
  },
  defects: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        ...baseEntryProperties,
        subjectIds: {type: 'array', items: {type: 'string'}, description: '非空数组，引用涉及的 objects[].id'},
        relationIds: {type: 'array', items: {type: 'string'}, description: '可选数组，引用 relations[].id'},
        quantityIds: {type: 'array', items: {type: 'string'}, description: '可选数组，引用 quantities[].id'},
      },
      required: [...baseRequired, 'subjectIds'],
    },
  },
  conditions: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        ...baseEntryProperties,
        aboutIds: {type: 'array', items: {type: 'string'}, description: '可选数组，引用相关条目 id'},
        requiredForAcceptance: {type: 'boolean', description: '必填布尔值：该条件是否纳入验收'},
      },
      required: [...baseRequired, 'requiredForAcceptance'],
    },
  },
  questions: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        ...baseEntryProperties,
        aboutIds: {type: 'array', items: {type: 'string'}, description: '可选数组，引用相关条目 id'},
      },
      required: baseRequired,
    },
  },
  nuisanceFactors: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        ...baseEntryProperties,
        aboutIds: {type: 'array', items: {type: 'string'}, description: '可选数组，引用相关条目 id'},
      },
      required: baseRequired,
    },
  },
};

export const ONTOLOGY_CONTENT_SCHEMA = {
  type: 'object',
  description: '完整项目本体对象（所有条目 ID 全局唯一；未知字段会被拒绝）',
  properties: ONTOLOGY_SECTION_SCHEMAS,
  required: ['goal', 'sources'],
};

export const ONTOLOGY_PATCH_SCHEMA = {
  type: 'object',
  description: '增量补丁（按 id 合并到当前/待确认本体；未提供的分段保留原状或初始化为空数组）',
  properties: {
    ...ONTOLOGY_SECTION_SCHEMAS,
    remove_ids: {type: 'array', items: {type: 'string'}, description: '要删除的条目 id 列表'},
    remove_source_ids: {type: 'array', items: {type: 'string'}, description: '要删除的 sources[].id 列表'},
  },
};

export const ONTOLOGY_SCHEMA_HINT = {
  requiredTopLevel: ['goal', 'sources'],
  sourceFields: '{id, kind: "human"|"document"|"agent"|"sim_spec", ref, text}',
  entryBaseFields: '{id, name, description, state: "known"|"assumed"|"unresolved"|"refuted", sourceIds: ["src-id"]}',
  sectionExtraRequiredFields: {
    objects: '(optional: parentId)',
    relations: 'subjectId, objectId, predicate (both must reference distinct objects[].id)',
    quantities: 'subjectIds: [objId], unit (optional: referenceIds, relationId)',
    defects: 'subjectIds: [objId] (optional: relationIds, quantityIds)',
    conditions: 'requiredForAcceptance: boolean (optional: aboutIds)',
    questions: '(optional: aboutIds)',
    nuisanceFactors: '(optional: aboutIds)',
  },
};

function upsertById(existing = [], incoming = [], removeIds = new Set()) {
  const out = [];
  const indexById = new Map();
  for (const item of existing) {
    if (!item || typeof item !== 'object') continue;
    if (removeIds.has(item.id)) continue;
    indexById.set(item.id, out.length);
    out.push(clone(item));
  }
  for (const item of incoming) {
    if (!item || typeof item !== 'object') continue;
    const copy = clone(item);
    if (copy.id && indexById.has(copy.id)) {
      out[indexById.get(copy.id)] = copy;
    } else {
      if (copy.id) indexById.set(copy.id, out.length);
      out.push(copy);
    }
  }
  return out;
}

/**
 * Merge a full or incremental ontology proposal onto an existing base document.
 * Always produces a full `agentcv-project-understanding-1` content payload ready
 * for strict `proposeUnderstanding()` validation.
 */
export function mergeOntologyDraft(baseContent, patch) {
  if (!isPlainObject(patch)) {
    throw new Error('本体补丁 patch 须为对象');
  }
  const base = isPlainObject(baseContent) ? clone(baseContent) : {};
  const removeIds = new Set(Array.isArray(patch.remove_ids) ? patch.remove_ids.filter(id => typeof id === 'string') : []);
  const removeSourceIds = new Set(Array.isArray(patch.remove_source_ids) ? patch.remove_source_ids.filter(id => typeof id === 'string') : []);

  const next = {
    goal: typeof patch.goal === 'string' ? patch.goal : (base.goal ?? ''),
    sources: upsertById(base.sources || [], Array.isArray(patch.sources) ? patch.sources : [], removeSourceIds),
  };

  for (const section of ALL_SECTIONS) {
    const hasBase = Array.isArray(base[section]);
    const hasIncoming = Array.isArray(patch[section]);
    if (!REQUIRED_SECTIONS.includes(section) && !hasBase && !hasIncoming) continue;
    next[section] = upsertById(hasBase ? base[section] : [], hasIncoming ? patch[section] : [], removeIds);
  }
  return next;
}

export function normalizeFullOntologyContent(content) {
  if (!isPlainObject(content)) {
    throw new Error('本体内容 content 须为对象');
  }
  const copy = clone(content);
  for (const section of REQUIRED_SECTIONS) {
    if (copy[section] === undefined) copy[section] = [];
  }
  return copy;
}

/**
 * Collect all structural and cross-reference validation issues with exact JSON
 * field paths so an agent can fix every schema mistake in a single turn.
 */
export function collectOntologyIssues(content, limit = 24) {
  const issues = [];
  const add = (path, message) => {
    if (issues.length < limit) issues.push(`${path}: ${message}`);
  };
  if (!isPlainObject(content)) {
    return ['content: 须为 JSON 对象'];
  }
  const allowedTop = new Set(['goal', 'sources', ...ALL_SECTIONS]);
  for (const key of Object.keys(content)) {
    if (!allowedTop.has(key)) add(key, `未知顶层字段（仅允许 ${[...allowedTop].join(', ')}）`);
  }
  if (!isNonEmptyString(content.goal) || content.goal.length > 16000) {
    add('goal', '须为 1–16000 字的非空字符串');
  }
  const sourceIds = new Set();
  if (!Array.isArray(content.sources) || !content.sources.length) {
    add('sources', '须为非空数组，每项包含 {id, kind, ref, text}');
  } else {
    content.sources.forEach((src, i) => {
      const p = `sources[${i}]`;
      if (!isPlainObject(src)) {
        add(p, '须为对象 {id, kind, ref, text}');
        return;
      }
      if (!isNonEmptyString(src.id)) add(`${p}.id`, '须为非空字符串');
      else if (sourceIds.has(src.id)) add(`${p}.id`, `重复的来源 id "${src.id}"`);
      else sourceIds.add(src.id);
      if (!SOURCE_KINDS.includes(src.kind)) add(`${p}.kind`, `须为 ${SOURCE_KINDS.join(' | ')}`);
      if (!isNonEmptyString(src.ref) || src.ref.length > 2000) add(`${p}.ref`, '须为非空字符串（来源位置/标签，≤2000字）');
      if (!isNonEmptyString(src.text) || src.text.length > 20000) add(`${p}.text`, '须为非空字符串（来源原文/摘录，≤20000字）');
    });
  }

  const entryKinds = new Map();
  for (const section of ALL_SECTIONS) {
    if (!REQUIRED_SECTIONS.includes(section) && content[section] === undefined) continue;
    const list = content[section];
    if (!Array.isArray(list)) {
      add(section, '须为数组');
      continue;
    }
    list.forEach((entry, i) => {
      const p = `${section}[${i}]`;
      if (!isPlainObject(entry)) {
        add(p, '须为对象');
        return;
      }
      if (!isNonEmptyString(entry.id)) add(`${p}.id`, '须为非空字符串');
      else if (entryKinds.has(entry.id)) add(`${p}.id`, `条目 id "${entry.id}" 与 ${entryKinds.get(entry.id)} 重复`);
      else entryKinds.set(entry.id, section);
      if (!isNonEmptyString(entry.name)) add(`${p}.name`, '须为非空字符串');
      if (!isNonEmptyString(entry.description)) add(`${p}.description`, '须为非空字符串');
      if (!EPISTEMIC_STATES.includes(entry.state)) add(`${p}.state`, `须为 ${EPISTEMIC_STATES.join(' | ')}`);
      if (entry.definitionScope !== undefined && !DEFINITION_SCOPES.includes(entry.definitionScope)) {
        add(`${p}.definitionScope`, `须为 ${DEFINITION_SCOPES.join(' | ')}`);
      }
      if (entry.ontologyType !== undefined && !ONTOLOGY_TYPES.includes(entry.ontologyType)) {
        add(`${p}.ontologyType`, `须为 ${ONTOLOGY_TYPES.join(' | ')}`);
      }
      if (entry.observability !== undefined) {
        if (!isPlainObject(entry.observability) || !OBSERVABILITY_STATUSES.includes(entry.observability.status)) {
          add(`${p}.observability.status`, `须为 ${OBSERVABILITY_STATUSES.join(' | ')}`);
        }
      }
      if (!Array.isArray(entry.sourceIds) || !entry.sourceIds.length) {
        add(`${p}.sourceIds`, '须为非空数组，引用 sources[].id');
      } else {
        for (const sid of entry.sourceIds) {
          if (typeof sid !== 'string' || !sourceIds.has(sid)) {
            add(`${p}.sourceIds`, `引用了不存在的来源 id "${sid}"`);
          }
        }
      }
    });
  }

  const checkIdArray = (entry, path, key, allowedKinds, required = false) => {
    const val = entry[key];
    if (val === undefined) {
      if (required) add(`${path}.${key}`, `缺少必填数组字段，须引用 ${allowedKinds.join('/')} 中的 id`);
      return;
    }
    if (!Array.isArray(val) || (required && !val.length)) {
      add(`${path}.${key}`, `须为${required ? '非空' : ''}字符串数组，引用 ${allowedKinds ? allowedKinds.join('/') : '已有条目'} 的 id`);
      return;
    }
    for (const ref of val) {
      if (typeof ref !== 'string' || !entryKinds.has(ref) || (allowedKinds && !allowedKinds.includes(entryKinds.get(ref)))) {
        add(`${path}.${key}`, `引用 "${ref}" 不存在或类型不符（要求 ${allowedKinds ? allowedKinds.join('/') : '已有条目'}）`);
      }
    }
  };

  if (Array.isArray(content.objects)) {
    content.objects.forEach((e, i) => {
      if (!isPlainObject(e) || e.parentId === undefined) return;
      if (entryKinds.get(e.parentId) !== 'objects' || e.parentId === e.id) {
        add(`objects[${i}].parentId`, '须引用另一个 objects[].id');
      }
    });
  }
  if (Array.isArray(content.relations)) {
    content.relations.forEach((e, i) => {
      if (!isPlainObject(e)) return;
      const p = `relations[${i}]`;
      if (entryKinds.get(e.subjectId) !== 'objects') add(`${p}.subjectId`, '须引用已存在的 objects[].id');
      if (entryKinds.get(e.objectId) !== 'objects') add(`${p}.objectId`, '须引用已存在的 objects[].id');
      if (e.subjectId && e.subjectId === e.objectId) add(`${p}.objectId`, '不能与 subjectId 相同');
      if (!isNonEmptyString(e.predicate) || e.predicate.length > 200) add(`${p}.predicate`, '须为非空字符串（关系含义，≤200字）');
      if (e.qualifiers !== undefined && !isPlainObject(e.qualifiers)) add(`${p}.qualifiers`, '须为对象');
    });
  }
  if (Array.isArray(content.quantities)) {
    content.quantities.forEach((e, i) => {
      if (!isPlainObject(e)) return;
      const p = `quantities[${i}]`;
      checkIdArray(e, p, 'subjectIds', ['objects'], true);
      checkIdArray(e, p, 'referenceIds', ['objects'], false);
      if (e.relationId !== undefined && entryKinds.get(e.relationId) !== 'relations') {
        add(`${p}.relationId`, `引用的关系 "${e.relationId}" 不存在`);
      }
      if (!isNonEmptyString(e.unit) || e.unit.length > 100) add(`${p}.unit`, '须为非空字符串（单位，如 px / mm）');
    });
  }
  if (Array.isArray(content.defects)) {
    content.defects.forEach((e, i) => {
      if (!isPlainObject(e)) return;
      const p = `defects[${i}]`;
      checkIdArray(e, p, 'subjectIds', ['objects'], true);
      checkIdArray(e, p, 'relationIds', ['relations'], false);
      checkIdArray(e, p, 'quantityIds', ['quantities'], false);
    });
  }
  if (Array.isArray(content.conditions)) {
    content.conditions.forEach((e, i) => {
      if (!isPlainObject(e)) return;
      const p = `conditions[${i}]`;
      checkIdArray(e, p, 'aboutIds', null, false);
      if (typeof e.requiredForAcceptance !== 'boolean') {
        add(`${p}.requiredForAcceptance`, '须为布尔值 (true 或 false)');
      }
    });
  }
  for (const section of ['questions', 'nuisanceFactors']) {
    if (!Array.isArray(content[section])) continue;
    content[section].forEach((e, i) => {
      if (isPlainObject(e)) checkIdArray(e, `${section}[${i}]`, 'aboutIds', null, false);
    });
  }
  return issues;
}

export function assertOntologyPayload(content) {
  const issues = collectOntologyIssues(content);
  if (issues.length) {
    throw new Error(`本体字段校验失败（共 ${issues.length} 项，请一次修完）：\n- ${issues.join('\n- ')}`);
  }
  return content;
}
