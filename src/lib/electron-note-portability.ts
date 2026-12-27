import type {
  OpenTextFileResult,
} from './electron-api';

const MARKDOWN_EXTENSION_PATTERN = /\.(md|markdown|txt)$/i;
const UNSAFE_FILE_NAME_CHARS = new Set(['<', '>', ':', '"', '/', '\\', '|', '?', '*']);

function sanitizeFileNameCharacter(character: string) {
  return character.charCodeAt(0) <= 31 || UNSAFE_FILE_NAME_CHARS.has(character) ? '-' : character;
}

/** A title as a file name without its extension. */
export function sanitizeFileName(title: string) {
  const baseName = title
    .trim()
    .split('')
    .map(sanitizeFileNameCharacter)
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .slice(0, 120)
    .trim();

  return baseName || 'Untitled';
}

export function sanitizeMarkdownFileName(title: string) {
  return `${sanitizeFileName(title)}.md`;
}

function cleanMarkdownHeadingText(value: string) {
  return value
    .replace(/\s+#+\s*$/g, '')
    .trim();
}

function getFallbackTitleFromFileName(fileName: string) {
  return fileName
    .replace(MARKDOWN_EXTENSION_PATTERN, '')
    .trim()
    || 'Untitled';
}

export function extractMarkdownTitle(content: string, fileName: string) {
  const firstH1 = content
    .split(/\r?\n/)
    .map((line) => line.match(/^#(?!#)\s+(.+)$/)?.[1])
    .find((value): value is string => Boolean(value?.trim()));

  return firstH1
    ? cleanMarkdownHeadingText(firstH1) || getFallbackTitleFromFileName(fileName)
    : getFallbackTitleFromFileName(fileName);
}

export function buildMarkdownImportInput(file: OpenTextFileResult, parentFolderId?: string) {
  return {
    title: extractMarkdownTitle(file.content, file.fileName),
    content: file.content,
    ...(parentFolderId ? { parentFolderId } : {}),
  };
}

const MAX_MARKDOWN_BYTES = 10 * 1024 * 1024;

/** A note from a file that was dropped or pasted. A copy among other files keeps its name; elsewhere it gets its title as an import does. */
export async function readNoteFile(file: File, keepsFileName: boolean) {
  if (file.size > MAX_MARKDOWN_BYTES) throw new Error(`“${file.name}” is larger than 10 MiB.`);
  const content = await file.text();
  return {
    title: keepsFileName ? file.name.replace(/\.[^.]+$/, '') : extractMarkdownTitle(content, file.name),
    content,
  };
}

export function buildMarkdownExportInput(title: string, content: string) {
  return {
    defaultFileName: sanitizeMarkdownFileName(title || 'Untitled'),
    content,
    filters: [
      { name: 'Markdown', extensions: ['md'] },
      { name: 'Text', extensions: ['txt'] },
    ],
  };
}
