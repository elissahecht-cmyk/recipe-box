// In-memory hand-off between the import screens and the editor.
// A "queue" lets a multi-recipe PDF be reviewed one recipe at a time.
export const drafts = { draft: null, queue: [], queueTotal: 0, onNext: null };

export function setDraft(d) { drafts.draft = d; if (d?._sort) drafts.sort = d._sort; }
export function takeDraft() { return drafts.draft; }
export function setQueue(items, onNext) { drafts.queue = items; drafts.queueTotal = items.length; drafts.onNext = onNext; }
export function clearQueue() { drafts.queue = []; drafts.queueTotal = 0; drafts.onNext = null; }
