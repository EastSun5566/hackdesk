import { forwardRef, useContext, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DragEvent } from 'react';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { bracketMatching, foldKeymap, indentOnInput } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches, openSearchPanel, search } from '@codemirror/search';
import { Annotation, Compartment, EditorState, Prec, type ChangeSpec, type Extension } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  keymap,
  rectangularSelection,
  showPanel,
} from '@codemirror/view';
import { inlineAttachmentExtension } from 'inline-attacher';

import type {
  MarkdownEditorAi,
  MarkdownEditorDictation,
  MarkdownEditorHandle,
  MarkdownEditorNoteLinks,
  MarkdownEditorProps,
} from '@/components/markdown-editor-types';
import { useTheme } from '@/components/theme-provider';
import { toDocumentText } from '@/core/documents/document';
import { minimalChange } from '@/core/documents/minimal-change';
import { openDocument } from '@/core/documents/open-documents';
import { createReplica } from '@/core/documents/replica';
import { registerEditorNavigationKeymap } from '@/lib/editor-navigation-keymap';
import { resolveWorkbenchShortcut } from '@/lib/electron-actions';
import { toCodeMirrorKeys } from '@/lib/keyboard-shortcuts';
import type { EditorMode } from '@/lib/settings';
import type { ResolvedThemeMode } from '@/lib/themes';
import type { LocalImageContext } from '@/lib/local-image';
import { ActionShortcutContext } from '@/pages/electron-home/ActionShortcutContext';
import { markdownFences } from '@/pages/electron-home/built-in-plugins';
import { readFocusEditorOnOpen } from '@/pages/electron-home/note-focus-preference';
import { getInitialCursor, hideInitialSelection } from './hfm-decoration-ranges';

import { aiInline, formatAiShortcut, openAiInlineMenu, type AiInlineHost } from './ai-inline/extension';
import { getAiInlineTarget, IDLE_AI_INLINE, type AiInlineState } from './ai-inline/state';
import { dictation as dictationExtension, toggleDictation, type DictationHost } from './dictation/extension';
import { noteEmbeds, type NoteEmbedHost } from './note-embeds/extension';
import { hackmdCompletions, type NoteLinksHost } from './hackmd-completions';
import { resolveCodeLanguage } from './hackmd-code-languages';
import { hackmdPanelSpacing } from './block-spacing';
import { hfmBlocks, setLocalImageContext } from './hfm-blocks';
import { hackmdTables } from './hackmd-tables';
import { helixPendingKeys } from './helix-pending-keys';
import { hackmdInlinePreview } from './inline-preview';
import {
  clearInitialReveal,
  initialRevealExtension,
  revealExpectedRangeInEditor,
  revealTextInEditor,
  scheduleInitialRevealClear,
} from './initial-reveal';
import { createHackmdPreviewTheme } from './hackmd-preview-theme';
import { createImageUploadPlaceholder, IMAGE_UPLOAD_PROGRESS_TEXT } from './markdown-image';
import { emphasisPairSpace } from './emphasis-pairs';
import { createHackdeskSearchPanel } from './hackmd-search-panel';
import { hackmdLinkOpenAffordance } from './preview-links';
import { hackmdRichPreviewNavigation } from './rich-preview-navigation';
import { hackmdRichPreviewWidgets } from './rich-preview-widgets';
import { treeProgressPlugin } from './tree-progress';
import { editorHistoryKeymap } from './history-keymap';
import { editorStatusExtension } from './editor-status-extension';
import { useSplitStatusLine } from '@/pages/electron-home/split-status-line-preference';
import { useStatusLineVisible } from '@/pages/electron-home/status-line-preference';

// Find in Note keeps its keys ahead of the modal keymaps (Vim and Kakoune bind Ctrl-f), so it
// follows the user's Settings → Shortcuts choice: rebinding or clearing it frees those keys.
// Emacs mode keeps every Ctrl chord for itself.
function createReservedAppShortcutExtension(editorMode: EditorMode, findKeys: readonly string[]): Extension {
  if (editorMode === 'emacs' || findKeys.length === 0) {
    return [];
  }

  return Prec.highest(keymap.of(findKeys.map((key) => ({
    key,
    run: (view: EditorView) => openSearchPanel(view),
  }))));
}

function useFindInNoteKeys() {
  const { shortcuts, characterShortcutsEnabled } = useContext(ActionShortcutContext);
  const config = resolveWorkbenchShortcut('find-in-note', shortcuts, characterShortcutsEnabled);
  // CodeMirror resolves its own `Mod` from navigator.platform; match it.
  const keys = toCodeMirrorKeys(config, navigator.platform).join('\n');
  return useMemo(() => (keys ? keys.split('\n') : []), [keys]);
}

type MenuShortcutPolicySetter = NonNullable<
  NonNullable<typeof window.hackdeskAPI>['app']['setMenuShortcutsIgnored']
>;

let activeMenuShortcutPolicySetter: MenuShortcutPolicySetter | null = null;
let nativeMenuShortcutsIgnored = false;

function syncNativeMenuShortcutsForActiveEditor() {
  const api = window.hackdeskAPI;
  const setter = api?.app.setMenuShortcutsIgnored;
  const supportsEditorShortcutPolicy = api?.platform !== 'darwin' && Boolean(setter);
  const activeElement = document.activeElement;
  const shouldIgnore = supportsEditorShortcutPolicy
    && activeElement instanceof Element
    && Boolean(activeElement.closest('.cm-editor[data-editor-mode="emacs"]'));

  if (activeMenuShortcutPolicySetter && activeMenuShortcutPolicySetter !== setter) {
    if (nativeMenuShortcutsIgnored) {
      void activeMenuShortcutPolicySetter(false);
    }
    nativeMenuShortcutsIgnored = false;
  }

  activeMenuShortcutPolicySetter = setter ?? null;
  if (!activeMenuShortcutPolicySetter || shouldIgnore === nativeMenuShortcutsIgnored) {
    return;
  }

  nativeMenuShortcutsIgnored = shouldIgnore;
  void activeMenuShortcutPolicySetter(shouldIgnore);
}

const editorExtensions: Extension[] = [
  history(),
  drawSelection(),
  dropCursor(),
  indentOnInput(),
  bracketMatching(),
  closeBrackets(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  search({
    top: true,
    createPanel: createHackdeskSearchPanel,
  }),
  markdown({
    base: markdownLanguage,
    codeLanguages: resolveCodeLanguage,
  }),
  markdownLanguage.data.of({
    closeBrackets: { brackets: ['(', '[', '{', "'", '"', '*', '_', '`'] },
  }),
  emphasisPairSpace,
  treeProgressPlugin,
  editorStatusExtension,
  hackmdInlinePreview(),
  initialRevealExtension(),
  hackmdRichPreviewNavigation(),
  hackmdRichPreviewWidgets(markdownFences),
  hackmdPanelSpacing(),
  EditorView.lineWrapping,
  keymap.of([
    indentWithTab,
    ...closeBracketsKeymap,
    ...editorHistoryKeymap,
    ...searchKeymap,
    ...markdownKeymap,
    ...defaultKeymap,
    ...foldKeymap,
  ]),
];

type LatestRef<T> = {
  current: T;
};

type EditorRuntime = {
  view: EditorView | null;
  editorModeCompartment: Compartment;
  reservedShortcutCompartment: Compartment;
  themeCompartment: Compartment;
  appliedEditorMode: EditorMode;
  appliedResolvedMode: ResolvedThemeMode;
  editorModeRequestId: number;
  initialRevealClearTimer: number | null;
  lastInitialRevealText: string | null;
  pendingFocus: boolean;
  value: string;
  /** The editor's side of the note's document (RFC 0001, Documents). */
  replica: ReturnType<typeof createReplica> | null;
  editorMode: EditorMode;
  editorModeStatusHidden: boolean;
  findKeys: readonly string[];
  resolvedMode: ResolvedThemeMode;
  localImageContext: LocalImageContext | null;
};

type CreateEditorViewOptions = {
  parent: HTMLDivElement;
  runtime: EditorRuntime;
  aiHost: AiInlineHost;
  dictationHost: DictationHost;
  noteEmbedHost: NoteEmbedHost;
  noteLinksHost: NoteLinksHost;
  onAttachImageRef: LatestRef<MarkdownEditorProps['onAttachImage']>;
  onOpenLinkRef: LatestRef<MarkdownEditorProps['onOpenLink']>;
};

function createEditorRuntime(
  value: string,
  editorMode: EditorMode,
  findKeys: readonly string[],
  resolvedMode: ResolvedThemeMode,
  localImageContext: LocalImageContext | null,
): EditorRuntime {
  return {
    view: null,
    editorModeCompartment: new Compartment(),
    reservedShortcutCompartment: new Compartment(),
    themeCompartment: new Compartment(),
    appliedEditorMode: 'standard',
    appliedResolvedMode: resolvedMode,
    editorModeRequestId: 0,
    initialRevealClearTimer: null,
    lastInitialRevealText: null,
    pendingFocus: false,
    value,
    replica: null,
    editorMode,
    editorModeStatusHidden: false,
    findKeys,
    resolvedMode,
    localImageContext,
  };
}

function useLatestRef<T>(value: T): LatestRef<T> {
  const ref = useRef(value);

  useLayoutEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}

function revealWithRuntime(runtime: EditorRuntime, reveal: (view: EditorView) => boolean): boolean {
  const view = runtime.view;
  if (!view) {
    return false;
  }

  const revealed = reveal(view);
  if (!revealed) {
    return false;
  }

  scheduleInitialRevealClear(view, runtime.initialRevealClearTimer, (timer) => {
    runtime.initialRevealClearTimer = timer;
  });
  return true;
}

function clearInitialRevealWithRuntime(runtime: EditorRuntime): void {
  if (runtime.initialRevealClearTimer !== null) {
    window.clearTimeout(runtime.initialRevealClearTimer);
    runtime.initialRevealClearTimer = null;
  }

  const view = runtime.view;
  if (view) {
    clearInitialReveal(view);
  }
}

/** Marks a change that came from the note's document, which must not be sent back to it. */
const fromDocument = Annotation.define<boolean>();

function createHackmdEditorView({
  parent,
  runtime,
  aiHost,
  dictationHost,
  noteEmbedHost,
  noteLinksHost,
  onAttachImageRef,
  onOpenLinkRef,
}: CreateEditorViewOptions) {
  const doc = toDocumentText(runtime.value);
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: { anchor: getInitialCursor(doc) },
      extensions: [
        ...(!readFocusEditorOnOpen() ? hideInitialSelection : []),
        runtime.reservedShortcutCompartment.of(createReservedAppShortcutExtension(runtime.editorMode, runtime.findKeys)),
        runtime.editorModeCompartment.of([]),
        hackmdLinkOpenAffordance(onOpenLinkRef),
        ...editorExtensions,
        hfmBlocks(runtime.localImageContext),
        hackmdTables(onOpenLinkRef),
        aiInline(aiHost),
        dictationExtension(dictationHost),
        noteEmbeds(noteEmbedHost),
        hackmdCompletions(noteLinksHost),
        runtime.themeCompartment.of(createHackmdPreviewTheme(runtime.resolvedMode)),
        inlineAttachmentExtension({
          allowedTypes: ['image/jpeg', 'image/png', 'image/jpg', 'image/gif', 'image/webp'],
          onFileReceived: (file) => Boolean(onAttachImageRef.current && file.type.startsWith('image/')),
          progressText: IMAGE_UPLOAD_PROGRESS_TEXT,
          // The owner replaces the placeholder in the originating note, so this
          // view must not rewrite its document after it may have been destroyed.
          onFileUploadSucceed: () => false,
          onFileUploadError: () => false,
          uploadHandler: async ({ file }) => {
            const handler = onAttachImageRef.current;
            const view = runtime.view;
            if (!handler || !view) {
              throw new Error('Image attachments are unavailable.');
            }

            // Runs synchronously right after the progress text is inserted at the cursor.
            const head = view.state.selection.main.head;
            const from = head - IMAGE_UPLOAD_PROGRESS_TEXT.length;
            if (from < 0 || view.state.sliceDoc(from, head) !== IMAGE_UPLOAD_PROGRESS_TEXT) {
              throw new Error('Could not place the image upload.');
            }

            const placeholder = createImageUploadPlaceholder();
            view.dispatch({
              changes: { from, to: head, insert: placeholder },
              selection: { anchor: from + placeholder.length },
            });
            await handler(file, placeholder);
            return {};
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(fromDocument))) {
            runtime.replica?.edit(update.changes);
          }
        }),
      ],
    }),
  });
}

export const HackmdMarkdownEditorCore = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(
  function HackmdMarkdownEditorCore({
    ai = null,
    dictation = null,
    noteLinks = null,
    editorMode = 'standard',
    initialRevealText = null,
    localImageContext = null,
    value,
    documentKey,
    onChange,
    onAttachImage,
    onOpenLink,
  }, ref) {
    const { resolvedMode } = useTheme();
    // The editor's own mode bar goes only while the split line shows the mode instead.
    const splitStatusLine = useSplitStatusLine();
    const statusLineVisible = useStatusLineVisible();
    const hideEditorModeStatus = splitStatusLine && statusLineVisible;
    const findKeys = useFindInNoteKeys();
    const parentRef = useRef<HTMLDivElement | null>(null);
    const onAttachImageRef = useLatestRef(onAttachImage);
    const onChangeRef = useLatestRef(onChange);
    const onOpenLinkRef = useLatestRef(onOpenLink);
    const aiRef = useLatestRef<MarkdownEditorAi | null>(ai);
    const dictationRef = useLatestRef<MarkdownEditorDictation | null>(dictation);
    const noteLinksRef = useLatestRef<MarkdownEditorNoteLinks | null>(noteLinks);
    const [noteEmbedHost] = useState<NoteEmbedHost>(() => ({
      describe: embed => noteLinksRef.current?.describe(embed) ?? Promise.resolve(null),
      open: embed => noteLinksRef.current?.openEmbed(embed),
    }));
    const [noteLinksHost] = useState<NoteLinksHost>(() => ({
      candidates: () => noteLinksRef.current?.candidates() ?? [],
      titleForUrl: url => noteLinksRef.current?.titleForUrl(url) ?? Promise.resolve(null),
      tags: () => noteLinksRef.current?.tags() ?? [],
      userName: () => noteLinksRef.current?.userName() ?? null,
    }));
    // `runtime` is the CodeMirror view's own mutable state, made once. Only the effects and the
    // imperative handle below change or read it; render never does, so nothing memoizes it.
    /* oxlint-disable react/immutability */
    const [runtime] = useState(() => createEditorRuntime(value, editorMode, findKeys, resolvedMode, localImageContext));
    const [aiPanel, setAiPanel] = useState<{ dom: HTMLElement; view: EditorView } | null>(null);
    const [aiSession, setAiSession] = useState<AiInlineState>(IDLE_AI_INLINE);
    const [aiHost] = useState<AiInlineHost>(() => ({
      isAvailable: () => aiRef.current?.available ?? false,
      showSelectionChip: () => aiRef.current?.selectionChip ?? false,
      shortcutLabel: formatAiShortcut,
      mountPanel: (dom, view) => setAiPanel({ dom, view }),
      releasePanel: dom => setAiPanel(current => (current?.dom === dom ? null : current)),
      onStateChange: (session, view) => {
        setAiSession(session);
        aiRef.current?.onSessionChange?.(session, view);
      },
    }));
    const [dictationHost] = useState<DictationHost>(() => ({
      start: callbacks => dictationRef.current?.start(callbacks) ?? null,
      shortcutLabel: () => dictationRef.current?.shortcutLabel ?? '',
      isShortcut: event => dictationRef.current?.isShortcut(event) ?? false,
    }));
    const dragDepthRef = useRef(0);
    const [isImageDragging, setIsImageDragging] = useState(false);

    useLayoutEffect(() => {
      const parent = parentRef.current;
      if (!parent) {
        return undefined;
      }

      const view = createHackmdEditorView({
        parent,
        runtime,
        aiHost,
        dictationHost,
        noteEmbedHost,
        noteLinksHost,
        onAttachImageRef,
        onOpenLinkRef,
      });

      const unregisterNavigationKeymap = registerEditorNavigationKeymap(view.dom, () => view.state.facet(keymap));
      runtime.view = view;
      runtime.appliedEditorMode = 'standard';
      runtime.appliedResolvedMode = runtime.resolvedMode;
      view.dom.dataset.editorMode = runtime.editorMode;
      view.dom.dataset.themeMode = runtime.resolvedMode;
      view.contentDOM.dataset.hackdeskFocusTarget = 'true';
      if (runtime.pendingFocus) {
        runtime.pendingFocus = false;
        view.focus();
      }

      return () => {
        runtime.editorModeRequestId += 1;
        clearInitialRevealWithRuntime(runtime);
        unregisterNavigationKeymap();
        view.destroy();
        if (runtime.view === view) {
          runtime.view = null;
          runtime.appliedEditorMode = 'standard';
          runtime.appliedResolvedMode = runtime.resolvedMode;
        }
      };
    }, [aiHost, dictationHost, noteEmbedHost, noteLinksHost, onAttachImageRef, onOpenLinkRef, runtime]);

    useLayoutEffect(() => {
      runtime.value = value;
    }, [runtime, value]);

    const ownKey = useId();
    const openRef = useRef<ReturnType<typeof openDocument> | null>(null);
    // Apart from creating the view: a new note gets another key when it is saved, and its editor stays.
    useLayoutEffect(() => {
      const view = runtime.view!;
      const opened = openDocument(documentKey ?? ownKey, runtime.value, (content) => onChangeRef.current(content));
      const { document } = opened;
      const applyToView = (changes: ChangeSpec) => view.dispatch({ changes, annotations: fromDocument.of(true) });
      const text = document.text.toString();
      if (view.state.doc.toString() !== text) applyToView(minimalChange(view.state.doc.toString(), text));

      const replica = createReplica({
        id: crypto.randomUUID(),
        version: document.version,
        origin: 'editor',
        send: document.receive,
        apply: applyToView,
      });
      runtime.replica = replica;
      openRef.current = opened;
      const unsubscribe = document.onDidChange(replica.receive);
      return () => {
        unsubscribe();
        opened.close();
        runtime.replica = null;
        openRef.current = null;
      };
    }, [documentKey, onChangeRef, ownKey, runtime]);

    // Publish the handle only after the CodeMirror view is ready.
    useImperativeHandle(ref, () => ({
      focus() {
        const view = runtime.view;
        if (!view) {
          runtime.pendingFocus = true;
          return;
        }

        view.focus();
      },
      getContentDOM() {
        return runtime.view?.contentDOM ?? null;
      },
      getMarkdown() {
        return runtime.view?.state.doc.toString() ?? runtime.value;
      },
      insertText(text: string) {
        const view = runtime.view;

        if (!view) {
          onChangeRef.current(`${runtime.value}${text}`);
          return;
        }

        const selection = view.state.selection.main;
        view.dispatch({
          changes: { from: selection.from, to: selection.to, insert: text },
          selection: { anchor: selection.from + text.length },
        });
        view.focus();
      },
      getSelection() {
        const view = runtime.view;
        if (!view) return { from: 0, to: 0, text: '' };
        const { from, to } = view.state.selection.main;
        return { from, to, text: view.state.sliceDoc(from, to) };
      },
      replaceRange(from: number, to: number, expected: string, text: string) {
        const view = runtime.view;
        if (!view || to > view.state.doc.length || view.state.sliceDoc(from, to) !== expected) return false;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from, head: from + text.length },
          scrollIntoView: true,
        });
        view.focus();
        return true;
      },
      openAiMenu() {
        const view = runtime.view;
        if (!view) return false;
        view.focus();
        return openAiInlineMenu(view, aiHost, getAiInlineTarget(view.state));
      },
      toggleDictation() {
        const view = runtime.view;
        if (!view || !dictationRef.current) return false;
        view.focus();
        return toggleDictation(view, dictationHost);
      },
      openSearch() {
        const view = runtime.view;
        if (!view) {
          return;
        }

        openSearchPanel(view);
      },
      revealText(query: string) {
        return revealWithRuntime(runtime, (view) => revealTextInEditor(view, query));
      },
      revealRange(from: number, to: number, expectedText: string) {
        return revealWithRuntime(runtime, (view) => revealExpectedRangeInEditor(view, from, to, expectedText));
      },
    }), [aiHost, dictationHost, dictationRef, onChangeRef, runtime]);

    useLayoutEffect(() => {
      const previous = runtime.localImageContext;
      if (previous?.vaultId === localImageContext?.vaultId
        && previous?.noteId === localImageContext?.noteId
        && previous?.relativePath === localImageContext?.relativePath) return;
      runtime.localImageContext = localImageContext;
      runtime.view?.dispatch({ effects: setLocalImageContext.of(localImageContext) });
    }, [localImageContext, runtime]);

    useLayoutEffect(() => {
      runtime.resolvedMode = resolvedMode;
      const view = runtime.view;
      if (!view || runtime.appliedResolvedMode === resolvedMode) {
        return;
      }

      view.dispatch({
        effects: runtime.themeCompartment.reconfigure(createHackmdPreviewTheme(resolvedMode)),
      });
      view.dom.dataset.themeMode = resolvedMode;
      runtime.appliedResolvedMode = resolvedMode;
    }, [resolvedMode, runtime]);

    useEffect(() => {
      runtime.editorMode = editorMode;
      const view = runtime.view;
      if (!view) {
        return undefined;
      }

      const requestId = runtime.editorModeRequestId + 1;
      runtime.editorModeRequestId = requestId;
      let cancelled = false;
      const cancelRequest = () => {
        cancelled = true;
        if (runtime.editorModeRequestId === requestId) {
          runtime.editorModeRequestId += 1;
        }
      };

      view.dom.dataset.editorMode = editorMode;

      if (editorMode === 'standard') {
        delete view.dom.dataset.editorModeLoading;
        delete view.dom.dataset.editorModeError;
        view.dispatch({
          effects: runtime.editorModeCompartment.reconfigure([]),
        });
        runtime.appliedEditorMode = 'standard';
        return cancelRequest;
      }

      if (runtime.appliedEditorMode === editorMode && runtime.editorModeStatusHidden === hideEditorModeStatus) {
        delete view.dom.dataset.editorModeLoading;
        delete view.dom.dataset.editorModeError;
        return cancelRequest;
      }

      view.dispatch({
        effects: runtime.editorModeCompartment.reconfigure([]),
      });
      runtime.appliedEditorMode = 'standard';

      view.dom.dataset.editorModeLoading = 'true';
      delete view.dom.dataset.editorModeError;

      void createEditorModeExtension(editorMode, hideEditorModeStatus)
        .then((extension) => {
          if (cancelled || runtime.editorModeRequestId !== requestId || runtime.view !== view) {
            return;
          }

          view.dispatch({
            effects: runtime.editorModeCompartment.reconfigure(extension),
          });
          view.dom.dataset.editorMode = editorMode;
          delete view.dom.dataset.editorModeLoading;
          delete view.dom.dataset.editorModeError;
          runtime.appliedEditorMode = editorMode;
          runtime.editorModeStatusHidden = hideEditorModeStatus;
        })
        .catch((error: unknown) => {
          if (cancelled || runtime.editorModeRequestId !== requestId || runtime.view !== view) {
            return;
          }

          delete view.dom.dataset.editorModeLoading;
          view.dom.dataset.editorModeError = 'true';
          console.error('Failed to load editor mode extension:', error);
        });

      return cancelRequest;
    }, [editorMode, hideEditorModeStatus, runtime]);

    useEffect(() => {
      runtime.findKeys = findKeys;
      runtime.view?.dispatch({
        effects: runtime.reservedShortcutCompartment.reconfigure(createReservedAppShortcutExtension(editorMode, findKeys)),
      });
    }, [editorMode, findKeys, runtime]);

    useEffect(() => {
      const view = runtime.view;
      const api = window.hackdeskAPI;
      const shouldManageMenuShortcuts = editorMode === 'emacs'
        && api?.platform !== 'darwin'
        && Boolean(api?.app.setMenuShortcutsIgnored);
      if (!view || !shouldManageMenuShortcuts) {
        return undefined;
      }

      const handleFocusOut = () => queueMicrotask(syncNativeMenuShortcutsForActiveEditor);

      view.dom.addEventListener('focusin', syncNativeMenuShortcutsForActiveEditor);
      view.dom.addEventListener('focusout', handleFocusOut);
      syncNativeMenuShortcutsForActiveEditor();

      return () => {
        view.dom.removeEventListener('focusin', syncNativeMenuShortcutsForActiveEditor);
        view.dom.removeEventListener('focusout', handleFocusOut);
        queueMicrotask(syncNativeMenuShortcutsForActiveEditor);
      };
    }, [editorMode, runtime]);

    useLayoutEffect(() => {
      openRef.current?.takeContent(value);
    }, [value]);

    useEffect(() => {
      const query = initialRevealText?.trim() ?? '';
      if (!query) {
        runtime.lastInitialRevealText = null;
        return;
      }

      if (runtime.lastInitialRevealText === query) {
        return;
      }

      runtime.lastInitialRevealText = query;
      revealWithRuntime(runtime, (view) => revealTextInEditor(view, query));
    }, [initialRevealText, runtime, value]);
    /* oxlint-enable react/immutability */

    const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
      if (!hasImageFile(event.dataTransfer)) {
        return;
      }

      dragDepthRef.current += 1;
      setIsImageDragging(true);
    };

    const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
      if (!hasImageFile(event.dataTransfer)) {
        return;
      }

      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsImageDragging(false);
      }
    };

    const handleDrop = () => {
      dragDepthRef.current = 0;
      setIsImageDragging(false);
    };

    return (
      // min-w-0 on both flex items: wide content (a max-content table, a long code line) would
      // otherwise set their automatic minimum width and push the centered column off-screen.
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <div
          ref={parentRef}
          className="markdown-editor min-h-0 min-w-0 flex-1 overflow-hidden"
          data-testid="hackmd-markdown-editor"
          onDragEnter={handleDragEnter}
          onDragOver={handleImageDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        />
        {isImageDragging ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-2 rounded-lg border border-primary-default/50 bg-primary-soft/20 px-3 py-2 text-xs font-medium text-primary-default"
            data-testid="markdown-editor-image-drop-affordance"
          >
            Drop image to attach
          </div>
        ) : null}
        {ai && aiPanel && aiSession.phase !== 'idle'
          ? createPortal(ai.renderPanel({ view: aiPanel.view, session: aiSession }), aiPanel.dom)
          : null}
      </div>
    );
  },
);

type VimModule = typeof import('@replit/codemirror-vim');
type HelixModule = typeof import('codemirror-helix');
type EmacsModule = typeof import('@replit/codemirror-emacs');
type KakouneModule = typeof import('codemirror-kakoune');
type LazyEditorMode = Exclude<EditorMode, 'standard'>;

let vimModulePromise: Promise<VimModule> | null = null;
let helixModulePromise: Promise<HelixModule> | null = null;
let emacsModulePromise: Promise<EmacsModule> | null = null;
let kakouneModulePromise: Promise<KakouneModule> | null = null;

async function createEditorModeExtension(editorMode: LazyEditorMode, hideBuiltinStatus: boolean): Promise<Extension> {
  switch (editorMode) {
  case 'vim':
    return loadVimModeExtension(hideBuiltinStatus);
  case 'helix':
    return loadHelixModeExtension();
  case 'emacs':
    return loadEmacsModeExtension();
  case 'kakoune':
    return loadKakouneModeExtension(hideBuiltinStatus);
  }
}

async function loadVimModeExtension(hideBuiltinStatus: boolean): Promise<Extension> {
  vimModulePromise ??= import('@replit/codemirror-vim');
  const { vim } = await vimModulePromise;
  return vim({ status: !hideBuiltinStatus });
}

async function loadHelixModeExtension(): Promise<Extension> {
  helixModulePromise ??= import('codemirror-helix');
  const { helix } = await helixModulePromise;
  return [helix({ drawSelection: false }), helixPendingKeys];
}

async function loadEmacsModeExtension(): Promise<Extension> {
  emacsModulePromise ??= import('@replit/codemirror-emacs');
  const { emacs } = await emacsModulePromise;
  return emacs();
}

async function loadKakouneModeExtension(hideBuiltinStatus: boolean): Promise<Extension> {
  kakouneModulePromise ??= import('codemirror-kakoune');
  const { getKakouneState, kakoune, setKakouneModeEffect } = await kakouneModulePromise;
  return [
    Prec.highest(keymap.of([{
      key: 'Escape',
      run: (view) => {
        const state = getKakouneState(view.state);
        if (state.mode !== 'insert' || state.searchPrompt !== null) {
          return false;
        }
        view.dispatch({ effects: setKakouneModeEffect.of('select') });
        return true;
      },
    }])),
    kakoune({ initialMode: 'select' }),
    ...(hideBuiltinStatus ? [] : [createKakouneStatusPanel(getKakouneState)]),
  ];
}

function createKakouneStatusPanel(
  getKakouneState: KakouneModule['getKakouneState'],
): Extension {
  return showPanel.of((view) => {
    const dom = document.createElement('div');
    dom.className = 'cm-kakoune-status-panel';
    dom.setAttribute('aria-label', 'Kakoune mode');
    dom.setAttribute('aria-live', 'polite');
    dom.setAttribute('role', 'status');

    const updateStatus = () => {
      dom.textContent = getKakouneState(view.state).mode === 'insert' ? 'INS' : 'SEL';
    };
    updateStatus();

    return {
      dom,
      update: updateStatus,
    };
  });
}

function hasImageFile(dataTransfer: DataTransfer) {
  return Array.from(dataTransfer.items ?? []).some((item) => (
    item.kind === 'file' && item.type.startsWith('image/')
  ));
}

function handleImageDragOver(event: DragEvent<HTMLDivElement>) {
  if (!hasImageFile(event.dataTransfer)) {
    return;
  }

  event.preventDefault();
}
