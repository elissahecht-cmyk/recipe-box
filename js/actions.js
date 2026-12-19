// Small app-wide actions shared by many screens.
import { state, setState } from './store.js';

export function openAdd(defaults = {}) { setState({ addSheet: { defaults } }); }
export function startSelecting() { setState({ selecting: true }); }
export function stopSelecting(clear = true) { setState({ selecting: false, selection: clear ? new Set() : state.selection }); }
export function openExport(opts) { setState({ exportSheet: opts }); }
export function openViewer(images, index = 0) { setState({ viewer: { images, index } }); }
