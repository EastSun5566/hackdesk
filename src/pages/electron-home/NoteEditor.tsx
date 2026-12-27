import {
  forwardRef, Suspense, useCallback, useContext, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
} from 'react';

import { useTheme } from '@/components/theme-provider';
import { AGENT } from '@/core/documents/agent-edits';
import { openDocument, OTHER_WINDOW } from '@/core/documents/open-documents';
import { createReplica } from '@/core/documents/replica';
import type { EditorHost } from '@/core/editor-host';
import { registerEditor, type Editor } from '@/core/editors';
import { getDesktopAPI } from '@/lib/desktop-api';
import { clearEditorStatus, publishEditorLink, publishEditorStatus } from '@/lib/editor-status-store';
import { resolveWorkbenchShortcut } from '@/lib/electron-actions';
import { toCodeMirrorKeys } from '@/lib/keyboard-shortcuts';
import { resolvePreviewImageSource, type LocalImageContext } from '@/lib/local-image';
import { createImageUploadPlaceholder } from '@/lib/markdown-image';
import type { EditorMode } from '@/lib/settings';
import { useLatest } from '@/lib/use-latest';
import { ActionShortcutContext } from './ActionShortcutContext';
import { usePluginContributions, NoteEditorComponent } from './plugins';
import { useFocusEditorOnOpen } from './note-focus-preference';
import { useSplitStatusLine } from './split-status-line-preference';
import { useStatusLineVisible } from './status-line-preference';

export type NoteEditorProps = {
  /** What features outside the editor attach to it, as it opens: later changes to this list do nothing. */
  extensions?: EditorHost['extensions'];
  localImageContext?: LocalImageContext | null;
  editorMode?: EditorMode;
  /** Names the note, so all its editors work on one document. Without it the text is this editor's own. */
  documentKey?: string | null;
  /** The note's text, as the workspace holds it. */
  value: string;
  onChange: (value: string) => void;
  /** Uploads an image and puts it where `placeholder` is in the note. */
  onAttachImage?: (file: File, placeholder: string) => Promise<unknown>;
  onOpenLink?: EditorHost['openLink'];
};

const NO_EXTENSIONS: EditorHost['extensions'] = [];

function reportStatus(status: Parameters<EditorHost['reportStatus']>[0]) {
  if (status) publishEditorStatus(status);
  else clearEditorStatus();
}

function setMenuShortcutsIgnored(ignored: boolean) {
  void getDesktopAPI()?.app.setMenuShortcutsIgnored?.(ignored);
}

function useFindInNoteKeys() {
  const { shortcuts, characterShortcutsEnabled } = useContext(ActionShortcutContext);
  const config = resolveWorkbenchShortcut('find-in-note', shortcuts, characterShortcutsEnabled);
  // CodeMirror resolves its own `Mod` from navigator.platform; match it.
  const keys = toCodeMirrorKeys(config, navigator.platform).join('\n');
  return useMemo(() => (keys ? keys.split('\n') : []), [keys]);
}

/** The note's one document, for an editor to connect to; it takes in what the workspace holds. */
function useNoteDocument({ documentKey, value, onChange }: Pick<NoteEditorProps, 'documentKey' | 'value' | 'onChange'>) {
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
      apply: (changes, origin) => apply(changes, origin === AGENT ? 'alone' : origin !== OTHER_WINDOW),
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
export const NoteEditor = forwardRef<Editor | null, NoteEditorProps>(function NoteEditor({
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
  const { fences } = usePluginContributions();
  // The editor's own mode bar goes only while the split line shows the mode instead.
  const splitStatusLine = useSplitStatusLine();
  const statusLineVisible = useStatusLineVisible();
  const findKeys = useFindInNoteKeys();
  const focusOnOpen = useFocusEditorOnOpen();
  const { vaultId, noteId, relativePath } = localImageContext ?? {};
  const imageUrl = useCallback((source: string) => resolvePreviewImageSource(
    source,
    vaultId && noteId && relativePath ? { vaultId, noteId, relativePath } : null,
  ), [vaultId, noteId, relativePath]);
  const attachImage = useMemo<EditorHost['attachImage']>(() => onAttachImage && ((file, insert) => {
    const placeholder = createImageUploadPlaceholder();
    insert(placeholder);
    return onAttachImage(file, placeholder);
  }), [onAttachImage]);
  const connect = useNoteDocument({ documentKey, value, onChange });
  const [editor, setEditor] = useState<Editor | null>(null);
  const register = useCallback<EditorHost['register']>((element, next) => {
    const unregister = registerEditor(element, next, documentKey);
    setEditor(next);
    return () => {
      unregister();
      setEditor(null);
    };
  }, [documentKey]);
  useImperativeHandle<Editor | null, Editor | null>(ref, () => editor, [editor]);

  return (
    <Suspense
      fallback={(
        <div role="status" aria-busy="true" aria-label="Loading editor" className="markdown-editor min-h-0 flex-1 overflow-hidden bg-background-default" />
      )}
    >
      <NoteEditorComponent
        text={value}
        host={{
          mode: editorMode,
          showMode: !(splitStatusLine && statusLineVisible),
          findKeys,
          theme: resolvedMode,
          focusOnOpen,
          imageUrl,
          fences,
          extensions,
          connect,
          register,
          reportStatus,
          reportLink: publishEditorLink,
          attachImage,
          openLink: onOpenLink,
          setMenuShortcutsIgnored: getDesktopAPI()?.platform === 'darwin' ? undefined : setMenuShortcutsIgnored,
        }}
      />
    </Suspense>
  );
});
