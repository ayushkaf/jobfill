/**
 * ESM entry used only by the node test harness (`test/`), which runs the real
 * adapter, matcher and fill engine against the fixtures under jsdom.
 *
 * Nothing here is shipped in the extension bundles.
 */
export { findQuestionBlocks, findResumeStep, findSubmitControl, getJobContext, isApplyPage, SITE } from './adapters/seek';
export { runFill, summarise, draftOpenTextAnswers, decideRemaining } from './engine/run';
export { fillBlock, currentValue } from './engine/filler';
export { matchRule, matchOption, normaliseQuestion } from './shared/matcher';
export { applyHighlights, clearHighlights, injectStyles, annotateReasons, stateOf } from './engine/highlight';
export { renderPanel, removePanel, panelRoot } from './panel';
export { structureOnly, looksSanitised, MAX_FEEDBACK_HTML } from './engine/sanitise';
export { checkScope, scopeOf, refusalReason, partitionBySafety } from './engine/safety';
export { normaliseHost, permissionPatternFor, isBuiltinHost, BUILTIN_HOSTS } from './shared/host';
export { planReconcile, scriptIdFor, hostFromScriptId } from './sites/reconcile';
export { rootOf, labelFor, ariaLabelledBy, resolveQuestionText, optionLabelFor, cleanText } from './adapters/labels';
export { findQuestionBlocksGeneric, DEFAULT_BUDGET } from './adapters/generic';
export { selectAdapter } from './adapters/index';
export { discover } from './adapters/generic';
export { planPass, gateSend, carriesPageContent } from './engine/detect';
