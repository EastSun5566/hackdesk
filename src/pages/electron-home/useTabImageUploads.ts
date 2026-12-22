import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from '@/components/ui/toast';

import { formatMarkdownImage } from '@/components/hackmd-live-preview/markdown-image';
import type { DocumentSummary, UploadNoteImageInput, UploadNoteImageResult } from '@/lib/electron-api';

import { getLocalRevision, LOCAL_VAULT_TEAM_PATH } from './local-vault-adapter';
import { getDraftKey, getTabDraft, type NoteWorkspaceState, type OpenNoteTab, type SavedNoteDocument } from './note-workspace';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export type TabImageUploadOptions = {
  scopeKey: string;
  getTabDocument: (tab: OpenNoteTab) => DocumentSummary | undefined;
  getWorkspaceSnapshot: (scopeKey: string) => NoteWorkspaceState | null;
  replaceTabPlaceholder: (scopeKey: string, tabId: string, placeholder: string, replacement: string, savedDocument?: SavedNoteDocument) => void;
  /** Re-reads a saved note whose workspace is no longer visible. */
  readTabDocument: (scopeKey: string, tab: OpenNoteTab) => Promise<DocumentSummary | undefined>;
  uploadImage: (document: DocumentSummary, input: UploadNoteImageInput, signal?: AbortSignal) => Promise<UploadNoteImageResult>;
};

/**
 * Finishes image uploads in the tab and workspace they started in. The editor
 * only inserts a unique placeholder; it may be gone by the time an upload ends.
 */
export function useTabImageUploads(options: TabImageUploadOptions) {
  const latest = useRef(options);
  const pending = useRef(new Map<string, Set<AbortController>>());
  const [uploadKeys, setUploadKeys] = useState<string[]>([]);
  useLayoutEffect(() => { latest.current = options; });
  useEffect(() => {
    const requests = pending.current;
    return () => {
      for (const controllers of requests.values()) for (const controller of controllers) controller.abort();
      requests.clear();
    };
  }, []);

  const cancelImageUpload = useCallback((tab: OpenNoteTab) => {
    for (const controller of pending.current.get(`${latest.current.scopeKey}:${tab.tabId}`) ?? []) controller.abort();
  }, []);
  const attachImageToTab = useCallback(async (tab: OpenNoteTab, file: File, placeholder: string) => {
    const { scopeKey, getTabDocument, uploadImage } = latest.current;
    let markdown: string | null = null;
    let failure: string | null = null;
    let controller: AbortController | undefined;
    const requestKey = `${scopeKey}:${tab.tabId}`;
    try {
      const document = getTabDocument(tab);
      if (!document) throw new Error('Save the draft before attaching images.');
      if (file.size > MAX_IMAGE_BYTES) throw new Error('Images cannot exceed 25 MiB.');
      if (document.teamPath !== LOCAL_VAULT_TEAM_PATH) {
        controller = new AbortController();
        const controllers = pending.current.get(requestKey) ?? new Set<AbortController>();
        controllers.add(controller);
        pending.current.set(requestKey, controllers);
        setUploadKeys([...pending.current.keys()]);
      }
      const bytes = await file.arrayBuffer();
      controller?.signal.throwIfAborted();
      const result = await uploadImage(document, {
        bytes,
        fileName: file.name || 'image',
        mimeType: file.type || 'application/octet-stream',
      }, controller?.signal);
      controller?.signal.throwIfAborted();
      markdown = formatMarkdownImage(file.name || 'image', result.link);
    } catch (error) {
      failure = controller?.signal.aborted
        ? 'Image upload cancelled. It may have reached HackMD.'
        : error instanceof Error ? error.message : 'Failed to insert image.';
    } finally {
      if (controller) {
        const controllers = pending.current.get(requestKey);
        controllers?.delete(controller);
        if (!controllers?.size) pending.current.delete(requestKey);
        setUploadKeys([...pending.current.keys()]);
      }
    }

    // Let the placeholder insertion commit before reading the workspace.
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    const current = latest.current;
    const snapshot = current.getWorkspaceSnapshot(scopeKey);
    const replacement = markdown ?? '';
    if (failure) {
      if (controller?.signal.aborted) toast.info(failure);
      else toast.error(failure);
    }

    // The placeholder is in the note's text, which any tab showing the note leads to. Once no tab
    // shows it, the image is not inserted.
    const target = snapshot
      && (Object.values(snapshot.tabs).find((candidate) => getDraftKey(candidate) === getDraftKey(tab)) ?? snapshot.tabs[tab.tabId]);
    if (!snapshot || !target) {
      if (markdown) toast.info('An image finished uploading after its tab was closed, so it was not inserted.');
      return;
    }

    const draft = getTabDraft(snapshot, target);
    if (draft?.content.includes(placeholder)) {
      current.replaceTabPlaceholder(scopeKey, target.tabId, placeholder, replacement);
      return;
    }

    // The note may have been saved with the placeholder while the upload ran,
    // possibly in a workspace that is no longer visible.
    if (!draft) {
      const document = current.scopeKey === scopeKey
        ? current.getTabDocument(target)
        : await current.readTabDocument(scopeKey, target).catch(() => undefined);
      if (document?.content.includes(placeholder)) {
        current.replaceTabPlaceholder(scopeKey, target.tabId, placeholder, replacement, {
          title: document.title,
          content: document.content,
          baseRevision: getLocalRevision(document),
        });
        return;
      }
    }

    // The user edited or removed the placeholder; do not guess where the image belongs.
    if (markdown) {
      toast.info('The image was uploaded, but its placeholder was changed, so it was not inserted.', { description: markdown });
    }
  }, []);
  const prefix = `${options.scopeKey}:`;
  const uploadingTabIds = uploadKeys.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
  return { attachImageToTab, cancelImageUpload, uploadingTabIds };
}
