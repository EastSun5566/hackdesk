import {
  forwardRef, lazy, Suspense, useCallback, useContext, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import type { Extension } from '@codemirror/state';

import { useTheme } from '@/components/theme-provider';
import { openDocument } from '@/core/documents/open-documents';
import { createReplica } from '@/core/documents/replica';
import type { EditorHost } from '@/core/editor-host';
import { registerEditor, type Editor } from '@/core/editors';
import { resolveWorkbenchShortcut } from '@/lib/electron-actions';
import { toCodeMirrorKeys } from '@/lib/keyboard-shortcuts';
import type { LocalImageContext } from '@/lib/local-image';
import type { EditorMode } from '@/lib/settings';
import { useLatest } from '@/lib/use-latest';
import { ActionShortcutContext } from '@/pages/electron-home/ActionShortcutContext';
import { markdownFences } from '@/pages/electron-home/built-in-plugins';
import { useFocusEditorOnOpen } from '@/pages/electron-home/note-focus-preference';
import { useSplitStatusLine } from '@/pages/electron-home/split-status-line-preference';
import { useStatusLineVisible } from '@/pages/electron-home/status-line-preference';

const LazyEditor = lazy(async () => {
  const module = await import('./hackmd-live-preview/HackmdMarkdownEditorCore');
  return { default: module.HackmdMarkdownEditorCore };
});

export type MarkdownEditorProps = {
  /** What features outside the editor attach to it, as it opens: later changes to this list do nothing. */
  extensions?: Extension;
  localImageContext?: LocalImageContext | null;
  editorMode?: EditorMode;
  /** Names the note, so all its editors work on one document. Without it the text is this editor's own. */
  documentKey?: string | null;
  /** The note's text, as the workspace holds it. */
  value: string;
  onChange: (value: string) => void;
  onAttachImage?: EditorHost['attachImage'];
  onOpenLink?: EditorHost['openLink'];
};

const NO_EXTENSIONS: Extension = [];

function useFindInNoteKeys() {
  const { shortcuts, characterShortcutsEnabled } = useContext(ActionShortcutContext);
  const config = resolveWorkbenchShortcut('find-in-note', shortcuts, characterShortcutsEnabled);
  // CodeMirror resolves its own `Mod` from navigator.platform; match it.
  const keys = toCodeMirrorKeys(config, navigator.platform).join('\n');
  return useMemo(() => (keys ? keys.split('\n') : []), [keys]);
}

/** The note's one document, for an editor to connect to; it takes in what the workspace holds. */
function useNoteDocument({ documentKey, value, onChange }: Pick<MarkdownEditorProps, 'documentKey' | 'value' | 'onChange'>) {
  const ownKey = useId();
  const key = documentKey ?? ownKey;
  const latest = useLatest({ value, onChange });
  const openRef = useRef<ReturnType<typeof openDocument> | null>(null);

  const connect = useCallback<EditorHost['connect']>((apply) => {
    const opened = openDocument(key, latest.current.value, (content) => latest.current.onChange(content));
    const { document } = opened;
    const replica = createReplica({
      id: crypto.randomUUID(),
      version: document.version,
      origin: 'editor',
      send: document.receive,
      apply,
    });
    const text = document.text.toString();
    const unsubscribe = document.onDidChange(replica.receive);
    openRef.current = opened;
    return {
      text,
      edit: replica.edit,
      close() {
        unsubscribe();
        opened.close();
        openRef.current = null;
      },
    };
  }, [key, latest]);

  useLayoutEffect(() => openRef.current?.takeContent(value), [value]);
  return connect;
}

/**
 * The editor of a note, with all it needs of the app. The ref is null until the editor is ready.
 */
export const MarkdownEditor = forwardRef<Editor | null, MarkdownEditorProps>(function MarkdownEditor({
  extensions = NO_EXTENSIONS,
  localImageContext = null,
  editorMode = 'standard',
  documentKey,
  value,
  onChange,
  onAttachImage,
  onOpenLink,
}, ref) {
  const { resolvedMode } = useTheme();
  // The editor's own mode bar goes only while the split line shows the mode instead.
  const splitStatusLine = useSplitStatusLine();
  const statusLineVisible = useStatusLineVisible();
  const findKeys = useFindInNoteKeys();
  const focusOnOpen = useFocusEditorOnOpen();
  const connect = useNoteDocument({ documentKey, value, onChange });
  const [editor, setEditor] = useState<Editor | null>(null);
  const register = useCallback<EditorHost['register']>((element, next) => {
    const unregister = registerEditor(element, next);
    setEditor(next);
    return () => {
      unregister();
      setEditor(null);
    };
  }, []);
  useImperativeHandle<Editor | null, Editor | null>(ref, () => editor, [editor]);

  return (
    <Suspense
      fallback={(
        <div role="status" aria-busy="true" aria-label="Loading editor" className="markdown-editor min-h-0 flex-1 overflow-hidden bg-background-default" />
      )}
    >
      <LazyEditor
        text={value}
        host={{
          mode: editorMode,
          showMode: !(splitStatusLine && statusLineVisible),
          findKeys,
          theme: resolvedMode,
          focusOnOpen,
          images: localImageContext,
          fences: markdownFences,
          extensions,
          connect,
          register,
          attachImage: onAttachImage,
          openLink: onOpenLink,
        }}
      />
    </Suspense>
  );
});
