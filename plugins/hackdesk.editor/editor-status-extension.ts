import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { countWordsInText } from '@hackdesk/plugin';
import type { EditorHost } from '@hackdesk/plugin/proposed';

type EditorMode = EditorHost['mode'];
type ReportStatus = EditorHost['reportStatus'];

const WORD_COUNT_DEBOUNCE_MS = 250;

type ActiveEditorStatus = {
  report: ReportStatus;
  editorMode: EditorMode;
  vimMode: string | null;
  kakouneMode: string | null;
  line: number;
  column: number;
  wordCount: number;
  wordCountTimer: number | undefined;
  vimDispose: (() => void) | undefined;
  vimAttaching: boolean;
};

let focusedView: EditorView | null = null;
/** Editors still mounted, newest last: one takes over as the source when the current one goes. */
const liveViews = new Set<EditorView>();
const viewStatuses = new WeakMap<EditorView, ActiveEditorStatus>();

function readEditorMode(view: EditorView): EditorMode {
  const mode = view.dom.dataset.editorMode;
  return mode === 'vim' || mode === 'helix' || mode === 'emacs' || mode === 'kakoune' ? mode : 'standard';
}

function formatVimMode(mode: string, subMode?: string) {
  const label = mode.toUpperCase();
  if (!subMode) return label;
  if (subMode === 'linewise') return 'VISUAL LINE';
  if (subMode === 'blockwise') return 'VISUAL BLOCK';
  return label;
}

function selectionPosition(view: EditorView) {
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  return { line: line.number, column: head - line.from + 1 };
}

function snapshotForView(status: ActiveEditorStatus): NonNullable<Parameters<ReportStatus>[0]> {
  return {
    active: true,
    editorMode: status.editorMode,
    vimMode: status.editorMode === 'vim' ? status.vimMode : null,
    kakouneMode: status.editorMode === 'kakoune' ? status.kakouneMode : null,
    line: status.line,
    column: status.column,
    wordCount: status.wordCount,
  };
}

function publishFocusedView() {
  const status = focusedView && viewStatuses.get(focusedView);
  status?.report(snapshotForView(status));
}

function scheduleWordCount(view: EditorView, status: ActiveEditorStatus) {
  window.clearTimeout(status.wordCountTimer);
  status.wordCountTimer = window.setTimeout(() => {
    if (focusedView !== view) return;
    status.wordCount = countWordsInText(view.state.doc.toString());
    publishFocusedView();
  }, WORD_COUNT_DEBOUNCE_MS);
}

function syncKakouneMode(view: EditorView, status: ActiveEditorStatus) {
  if (status.editorMode !== 'kakoune') return;
  const mode = view.dom.dataset.kakouneMode;
  status.kakouneMode = mode === 'insert' ? 'INS' : mode === 'select' ? 'SEL' : null;
}

async function attachVimListener(view: EditorView, status: ActiveEditorStatus) {
  status.vimDispose?.();
  status.vimDispose = undefined;
  if (status.editorMode !== 'vim' || status.vimAttaching) return;
  status.vimAttaching = true;
  let cm: ReturnType<typeof import('@replit/codemirror-vim').getCM> = null;
  try {
    const { getCM } = await import('@replit/codemirror-vim');
    cm = getCM(view);
  } catch {
    // The mode is a nicety: if Vim can't be reached (or the view is gone), show no mode.
    return;
  } finally {
    status.vimAttaching = false;
  }
  // Vim loads after the editor; until it has, updates keep retrying (see updateViewState).
  if (!cm || status.vimDispose) return;
  // Vim starts in Normal mode and only reports later changes.
  status.vimMode ??= 'NORMAL';
  if (focusedView === view) publishFocusedView();
  const onModeChange = (payload: { mode: string; subMode?: string }) => {
    status.vimMode = formatVimMode(payload.mode, payload.subMode);
    if (focusedView === view) publishFocusedView();
  };
  cm.on('vim-mode-change', onModeChange);
  status.vimDispose = () => cm.off('vim-mode-change', onModeChange);
}

function ensureStatus(view: EditorView, report: ReportStatus): ActiveEditorStatus {
  let status = viewStatuses.get(view);
  if (status) return status;
  const editorMode = readEditorMode(view);
  const position = selectionPosition(view);
  status = {
    report,
    editorMode,
    vimMode: null,
    kakouneMode: null,
    line: position.line,
    column: position.column,
    wordCount: countWordsInText(view.state.doc.toString()),
    wordCountTimer: undefined,
    vimDispose: undefined,
    vimAttaching: false,
  };
  syncKakouneMode(view, status);
  viewStatuses.set(view, status);
  void attachVimListener(view, status);
  return status;
}

function setFocusedView(view: EditorView | null) {
  focusedView = view;
  publishFocusedView();
}

function updateViewState(view: EditorView, status: ActiveEditorStatus, update: ViewUpdate) {
  const editorMode = readEditorMode(view);
  if (status.editorMode !== editorMode) {
    status.editorMode = editorMode;
    status.vimMode = null;
    void attachVimListener(view, status);
  } else if (status.editorMode === 'vim' && !status.vimDispose) {
    void attachVimListener(view, status);
  }
  syncKakouneMode(view, status);

  if (update.selectionSet) {
    const position = selectionPosition(view);
    status.line = position.line;
    status.column = position.column;
  }
  if (update.docChanged) {
    scheduleWordCount(view, status);
  } else if (update.selectionSet && focusedView === view) {
    publishFocusedView();
  }
}

/** Reports the mode, position and word count of the editor that has the focus, or had it last. */
export function editorStatus(report: ReportStatus) {
  return ViewPlugin.define((view) => {
    const status = ensureStatus(view, report);
    // No blur handling on purpose: leaving the editor keeps it as the status source, so the line
    // dims that half instead of emptying it. Another editor takes over on focus, or on destroy.
    const onFocus = () => setFocusedView(view);
    view.dom.addEventListener('focusin', onFocus);
    // A new editor with no other source (the first one, or after switching tabs) reports at once.
    liveViews.add(view);
    if (view.hasFocus || !focusedView) onFocus();

    return {
      update(update) {
        if (focusedView !== view) {
          if (!view.hasFocus) return;
          onFocus();
        }
        updateViewState(view, status, update);
      },
      destroy() {
        view.dom.removeEventListener('focusin', onFocus);
        status.vimDispose?.();
        window.clearTimeout(status.wordCountTimer);
        viewStatuses.delete(view);
        liveViews.delete(view);
        if (focusedView !== view) return;
        setFocusedView([...liveViews].at(-1) ?? null);
        if (!focusedView) report(null);
      },
    };
  });
}
