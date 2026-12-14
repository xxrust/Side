/**
 * Shared keyboard focus, editable-target, modal/popover, and button-blur guards
 * for AgentCV v2 workbench shortcut routing.
 */

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';
const MODAL_OR_POPOVER_SELECTOR = 'dialog, [role="dialog"], .v2-issue-center, .v2-compile-popover, .v2-factory-overlay';

export function isEditableTarget(target) {
  if (!target) return false;
  const node = target.nodeType === 3 ? target.parentElement : target;
  if (!node) return false;
  const tag = String(node.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (node.isContentEditable === true) return true;
  if (typeof node.getAttribute === 'function') {
    const ce = node.getAttribute('contenteditable');
    if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true;
    if (ce === 'false') return false;
  }
  if (typeof node.closest === 'function') {
    const editable = node.closest(EDITABLE_SELECTOR);
    if (editable) {
      const nearestCe = node.closest('[contenteditable]');
      if (nearestCe && nearestCe.getAttribute?.('contenteditable') === 'false') return false;
      return true;
    }
  }
  return false;
}

function isRootEventTarget(target, doc) {
  if (!target) return true;
  if (target === doc || target === doc?.body || target === doc?.documentElement) return true;
  return !target.tagName && target.nodeType == null;
}

export function isActiveEditableTarget(event, doc = globalThis.document) {
  if (isEditableTarget(event?.target)) return true;
  if (doc && isRootEventTarget(event?.target, doc) && isEditableTarget(doc.activeElement)) return true;
  return false;
}

export function isInsideModalOrPopover(node) {
  if (!node) return false;
  const el = node.nodeType === 3 ? node.parentElement : node;
  return Boolean(el && typeof el.closest === 'function' && el.closest(MODAL_OR_POPOVER_SELECTOR));
}

export function isElementVisible(node) {
  return Boolean(node && !node.hidden);
}

export function hasOpenModalDialog(doc = globalThis.document) {
  return Boolean(doc?.querySelector?.('dialog[open]'));
}

export function shouldBlockWorkbenchKeydown(event, {store, stage, datasetControls, doc = globalThis.document} = {}) {
  return Boolean(
    stage?.markEditor?.open ||
    datasetControls?.dialog?.open ||
    stage?.issuePanel?.dialog?.open ||
    hasOpenModalDialog(doc) ||
    store?.activity?.composition ||
    event?.isComposing
  );
}

export function blurNonModalButton(target, container = null, doc = globalThis.document) {
  const el = target?.nodeType === 3 ? target.parentElement : target;
  const btn = el && typeof el.closest === 'function'
    ? el.closest('button')
    : (String(el?.tagName || '').toUpperCase() === 'BUTTON' ? el : null);
  if (!btn || isInsideModalOrPopover(btn)) return false;

  let blurred = false;
  const active = doc?.activeElement || null;
  if ((!doc || active === btn) && typeof btn.blur === 'function') {
    btn.blur();
    blurred = true;
  }
  const currentActive = doc?.activeElement || null;
  if (
    currentActive &&
    currentActive !== btn &&
    String(currentActive.tagName || '').toUpperCase() === 'BUTTON' &&
    !isInsideModalOrPopover(currentActive) &&
    (!container || typeof container.contains !== 'function' || container.contains(currentActive))
  ) {
    currentActive.blur?.();
    blurred = true;
  }
  return blurred;
}

export function handleWorkbenchCaptureKeydown(e, {
  store,
  stage,
  palette,
  issueCenter,
  compilePopover,
  hasFactoryOverlay = () => false,
  closeIssueCenter,
  closeCompilePopover,
} = {}) {
  if (e.key !== 'Escape' || e.isComposing || store?.activity?.composition) return false;
  if (hasFactoryOverlay() || palette?.isOpen?.()) return false;
  if (isElementVisible(issueCenter) || isElementVisible(compilePopover)) {
    e.preventDefault();
    e.stopPropagation();
    closeIssueCenter?.();
    closeCompilePopover?.();
    return true;
  }
  if ((!store?.externalPreview && !store?.externalPreviewRequest) || store?.projection !== 'stage') return false;
  e.preventDefault();
  e.stopPropagation();
  store.clearExternalPreview();
  stage?.root?.focus?.({preventScroll: true});
  return true;
}

export function handleWorkbenchSingleKeydown(e, {
  store,
  stage,
  projections,
  palette,
  inGhostty = false,
  issueCenter,
  compilePopover,
  closeIssueCenter,
  closeCompilePopover,
  doc = globalThis.document,
} = {}) {
  if (e.defaultPrevented) return false;
  const key = String(e.key || '').toLowerCase();
  if (palette?.isOpen?.()) {
    if (key === 'escape') {
      palette.close();
      e.preventDefault();
      return true;
    }
    return false;
  }
  if (isElementVisible(issueCenter) || isElementVisible(compilePopover)) {
    if (key === 'escape' && !e.isComposing && !store?.activity?.composition) {
      e.preventDefault();
      closeIssueCenter?.();
      closeCompilePopover?.();
      return true;
    }
    return false;
  }
  if (inGhostty) {
    return key === 'escape' && Boolean(projections?.handleKeydown?.(e, {allowEditableEscape: true}));
  }
  if (isActiveEditableTarget(e, doc)) return false;

  if (projections?.handleKeydown?.(e)) return true;

  // Route single-key CAD shortcuts ONLY when STAGE owns focus (never while typing in Ghostty or Command Palette!)
  if (store?.projection === 'stage') {
    return Boolean(stage?.handleStageKeydown?.(e));
  }
  return false;
}
