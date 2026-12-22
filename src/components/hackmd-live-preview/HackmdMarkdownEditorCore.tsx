import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { bracketMatching, foldKeymap, indentOnInput } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches, openSearchPanel, search } from '@codemirror/search';
import { Annotation, Compartment, EditorState, Prec, type ChangeSpec, type Extension, type Text } from '@codemirror/state';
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

import { toDocumentText } from '@/core/documents/document';
import { minimalChange } from '@/core/documents/minimal-change';
import type { DocumentConnection, EditorComponent, EditorHost } from '@/core/editor-host';
import type { Editor } from '@/core/editors';
import type { EditorMode } from '@/lib/settings';
import type { ResolvedThemeMode } from '@/lib/themes';
import type { LocalImageContext } from '@/lib/local-image';
import { createImageUploadPlaceholder, IMAGE_UPLOAD_PROGRESS_TEXT } from '@/lib/markdown-image';
import { useLatest } from '@/lib/use-latest';
import { getInitialCursor, hideInitialSelection } from './hfm-decoration-ranges';

import { hackmdCompletions } from './hackmd-completions';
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
import { emphasisPairSpace } from './emphasis-pairs';
import { createHackdeskSearchPanel } from './hackmd-search-panel';
import { hackmdLinkOpenAffordance } from './preview-links';
import { hackmdRichPreviewNavigation } from './rich-preview-navigation';
import { hackmdRichPreviewWidgets } from './rich-preview-widgets';
import { getShortcutLetters } from './shortcut-letters';
import { treeProgressPlugin } from './tree-progress';
import { editorHistoryKeymap } from './history-keymap';
import { editorStatusExtension } from './editor-status-extension';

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

/** Made once; every editor uses them. */
const writingExtensions: Extension[] = [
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
];

const layoutAndKeyExtensions: Extension[] = [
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

type EditorRuntime = {
  view: EditorView | null;
  editorModeCompartment: Compartment;
  reservedShortcutCompartment: Compartment;
  themeCompartment: Compartment;
  appliedEditorMode: EditorMode;
  appliedResolvedMode: ResolvedThemeMode;
  editorModeRequestId: number;
  initialRevealClearTimer: number | null;
  /** The editor's side of the note's document. */
  connection: DocumentConnection | null;
  editorMode: EditorMode;
  editorModeStatusHidden: boolean;
  findKeys: readonly string[];
  resolvedMode: ResolvedThemeMode;
  localImageContext: LocalImageContext | null;
};

function createEditorRuntime({ mode, findKeys, theme, images }: EditorHost): EditorRuntime {
  return {
    view: null,
    editorModeCompartment: new Compartment(),
    reservedShortcutCompartment: new Compartment(),
    themeCompartment: new Compartment(),
    appliedEditorMode: 'standard',
    appliedResolvedMode: theme,
    editorModeRequestId: 0,
    initialRevealClearTimer: null,
    connection: null,
    editorMode: mode,
    editorModeStatusHidden: false,
    findKeys,
    resolvedMode: theme,
    localImageContext: images,
  };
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

function createHackmdEditorView({ parent, runtime, doc, hostRef }: {
  parent: HTMLDivElement;
  runtime: EditorRuntime;
  doc: Text;
  hostRef: { readonly current: EditorHost };
}) {
  const host = hostRef.current;
  const openLinkRef = { get current() { return hostRef.current.openLink; } };
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: { anchor: getInitialCursor(doc) },
      extensions: [
        ...(host.focusOnOpen ? [] : hideInitialSelection),
        runtime.reservedShortcutCompartment.of(createReservedAppShortcutExtension(runtime.editorMode, runtime.findKeys)),
        runtime.editorModeCompartment.of([]),
        hackmdLinkOpenAffordance(openLinkRef),
        ...writingExtensions,
        hackmdRichPreviewWidgets(host.fences),
        ...layoutAndKeyExtensions,
        hfmBlocks(runtime.localImageContext),
        hackmdTables(openLinkRef),
        host.extensions,
        hackmdCompletions(),
        runtime.themeCompartment.of(createHackmdPreviewTheme(runtime.resolvedMode)),
        inlineAttachmentExtension({
          allowedTypes: ['image/jpeg', 'image/png', 'image/jpg', 'image/gif', 'image/webp'],
          onFileReceived: (file) => Boolean(hostRef.current.attachImage && file.type.startsWith('image/')),
          progressText: IMAGE_UPLOAD_PROGRESS_TEXT,
          // The owner replaces the placeholder in the originating note, so this
          // view must not rewrite its document after it may have been destroyed.
          onFileUploadSucceed: () => false,
          onFileUploadError: () => false,
          uploadHandler: async ({ file }) => {
            const handler = hostRef.current.attachImage;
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
            runtime.connection?.edit(update.changes);
          }
        }),
      ],
    }),
  });
}

/** What the app asks of this editor. */
function createEditorContract(runtime: EditorRuntime, view: EditorView): Editor {
  return {
    getText: () => view.state.doc.toString(),
    getSelection: () => {
      const { from, to } = view.state.selection.main;
      return { from, to, text: view.state.sliceDoc(from, to) };
    },
    replaceText: (before, after) => {
      if (view.state.doc.toString() !== before) return false;
      view.dispatch({ changes: minimalChange(before, after), userEvent: 'input' });
      return true;
    },
    shortcutLetters: platform => getShortcutLetters(view, platform),
    focus: () => view.focus(),
    insertText: (text) => {
      const { from, to } = view.state.selection.main;
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
      view.focus();
    },
    openSearch: () => void openSearchPanel(view),
    revealText: query => revealWithRuntime(runtime, () => revealTextInEditor(view, query)),
    revealRange: (from, to, expectedText) => (
      revealWithRuntime(runtime, () => revealExpectedRangeInEditor(view, from, to, expectedText))
    ),
  };
}

export const HackmdMarkdownEditorCore: EditorComponent = ({ text, host }) => {
    const { mode: editorMode, showMode, findKeys, theme: resolvedMode, images: localImageContext, connect, register } = host;
    const hideEditorModeStatus = !showMode;
    const parentRef = useRef<HTMLDivElement | null>(null);
    const hostRef = useLatest(host);
    const openingText = useLatest(text);
    // `runtime` is the CodeMirror view's own mutable state, made once. Only the effects below change or
    // read it; render never does, so nothing memoizes it.
    /* oxlint-disable react/immutability */
    const [runtime] = useState(() => createEditorRuntime(host));
    const dragDepthRef = useRef(0);
    const [isImageDragging, setIsImageDragging] = useState(false);

    useLayoutEffect(() => {
      const parent = parentRef.current;
      if (!parent) {
        return undefined;
      }

      const view = createHackmdEditorView({ parent, runtime, doc: toDocumentText(openingText.current), hostRef });
      runtime.view = view;
      runtime.appliedEditorMode = 'standard';
      runtime.appliedResolvedMode = runtime.resolvedMode;
      view.dom.dataset.editorMode = runtime.editorMode;
      view.dom.dataset.themeMode = runtime.resolvedMode;
      view.contentDOM.dataset.hackdeskFocusTarget = 'true';

      return () => {
        runtime.editorModeRequestId += 1;
        clearInitialRevealWithRuntime(runtime);
        view.destroy();
        if (runtime.view === view) {
          runtime.view = null;
          runtime.appliedEditorMode = 'standard';
          runtime.appliedResolvedMode = runtime.resolvedMode;
        }
      };
    }, [hostRef, openingText, runtime]);

    // Apart from creating the view: a new note gets another document when it is saved, and its editor stays.
    useLayoutEffect(() => {
      const view = runtime.view!;
      const applyToView = (changes: ChangeSpec) => view.dispatch({ changes, annotations: fromDocument.of(true) });
      const connection = connect(applyToView);
      const shown = view.state.doc.toString();
      if (shown !== connection.text) applyToView(minimalChange(shown, connection.text));
      runtime.connection = connection;
      return () => {
        connection.close();
        runtime.connection = null;
      };
    }, [connect, runtime]);

    // Only once the editor has the note's text: the app may ask for it, or edit it, right away.
    useLayoutEffect(() => {
      const view = runtime.view!;
      return register(view.dom, createEditorContract(runtime, view));
    }, [register, runtime]);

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
      </div>
    );
};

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
