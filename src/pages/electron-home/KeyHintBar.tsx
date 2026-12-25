import { type CSSProperties, useEffect, useState } from 'react';

import { editorAt } from '@/core/editors';
import { getResolvedActionShortcut, type ElectronActionContext } from '@/lib/electron-actions';
import type { ElectronActionId } from '@/lib/electron-api';
import { useEditorLinks, useEditorStatus, type EditorStatusSnapshot } from '@/lib/editor-status-store';
import { getKeyHints, getLinkOpenHint, type KeyHint, type KeyHintContext } from '@/lib/key-hints';
import type { LeaderLevel } from '@/lib/leader-keys';
import { isMacPlatform, type ShortcutOverrides } from '@/lib/keyboard-shortcuts';
import { cn } from '@/lib/utils';

import { FOCUS_RING_INSET_CLASS, HACK_MODE_HIDDEN_CLASS } from './ui';
import { leaderSpacePreference } from './keyboard-feature-preferences';
import { usePluginContributions } from './plugins';
import { PluginStatusItems } from './PluginStatusItems';

/** How long after the last keystroke the bar comes back. */
const TYPING_PAUSE_MS = 1500;
const MODIFIERS = new Set(['Meta', 'Control', 'Alt']);

/** Where focus is now, read from the page so it never trails behind. */
export function currentContext(fallback: KeyHintContext): KeyHintContext {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement)) return fallback;
  if (element.matches('input[name="noteSearch"]')) return 'finder';
  const zone = element.closest<HTMLElement>('[data-hackdesk-focus]')?.dataset.hackdeskFocus;
  return zone === 'navigator' || zone === 'tabs' || zone === 'editor' || zone === 'inspector' ? zone : fallback;
}

/** How long the key is held alone before the bar names its click, so Cmd+S never flashes it. */
const LINK_MODIFIER_DELAY_MS = 300;

/**
 * Whether the key that opens links on a click (Cmd on macOS, Ctrl elsewhere) is held on its own.
 * Another key makes it a shortcut, not a click; pointer events carry the key too, so a release
 * the page never saw (under a native menu) is caught on the next move.
 */
function useLinkModifierHeld(platform: string) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const mac = isMacPlatform(platform);
    const primary = mac ? 'Meta' : 'Control';
    let timer: number | undefined;
    const set = (next: boolean) => {
      window.clearTimeout(timer);
      timer = undefined;
      setHeld(next);
    };
    const alone = (event: KeyboardEvent) => (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) && !event.altKey && !event.shiftKey;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => set(true), LINK_MODIFIER_DELAY_MS);
    };
    const down = (event: KeyboardEvent) => {
      if (event.key === primary && !event.repeat && alone(event)) arm();
      else if (event.key !== primary) set(false);
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === primary || !(mac ? event.metaKey : event.ctrlKey)) set(false);
      // Shift or Option let go with the key still held leaves it alone again.
      else if (MODIFIERS.has(event.key) || event.key === 'Shift') { if (alone(event)) arm(); }
    };
    const pointer = (event: PointerEvent) => { if (!(mac ? event.metaKey : event.ctrlKey)) set(false); };
    const release = () => set(false);
    const hidden = () => { if (document.hidden) set(false); };
    document.addEventListener('keydown', down, true);
    document.addEventListener('keyup', up, true);
    document.addEventListener('pointermove', pointer, true);
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('blur', release);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', down, true);
      document.removeEventListener('keyup', up, true);
      document.removeEventListener('pointermove', pointer, true);
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('blur', release);
    };
  }, [platform]);
  return held;
}

function isLeftContext(context: KeyHintContext) {
  return context === 'navigator' || context === 'finder';
}

function hintOptions(
  actionContext: ElectronActionContext,
  shortcuts: ShortcutOverrides | undefined,
  platform: string,
  characterShortcutsEnabled: boolean,
  leaderSpaceEnabled: boolean,
) {
  return { actionContext, shortcuts, platform, characterShortcutsEnabled, leaderSpaceEnabled };
}

function EditorStatusText({ status }: { status: EditorStatusSnapshot }) {
  if (!status.active) return null;
  const segments: string[] = [];
  if (status.vimMode) segments.push(status.vimMode);
  else if (status.kakouneMode) segments.push(status.kakouneMode);
  segments.push(`Ln ${status.line}, Col ${status.column}`);
  segments.push(status.wordCount === 1 ? '1 word' : `${status.wordCount} words`);
  return (
    <span className="shrink-0 tabular-nums" data-testid="editor-status-text">
      {segments.join(' · ')}
    </span>
  );
}

/** Where the link under the pointer goes; it takes the rest of the line and truncates. */
function LinkTarget({ url, className }: { url: string; className?: string }) {
  return <span className={cn('min-w-0 truncate', className)} data-testid="editor-link-target">{url}</span>;
}

/**
 * The click that opens the link the cursor is in, after the editor's keys. It never shrinks: when
 * the line is short of room, its URL goes first, then the editor's keys from the end.
 */
function CaretLinkHint({ hint, url }: { hint: KeyHint; url: string }) {
  return (
    <>
      <span data-testid="editor-caret-link-hint" className="flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap">
        <kbd className="rounded-sm border border-border-default bg-background-default px-1 leading-4 text-text-default">{hint.keys}</kbd>
        <span>{hint.label}</span>
      </span>
      <LinkTarget url={url} className="flex-1 basis-0" />
    </>
  );
}

function HintList({ hints }: { hints: KeyHint[] }) {
  if (!hints.length) return null;
  return (
    // Hints that don't fit wrap onto a second row that the fixed height clips, so a hint drops out
    // whole instead of being cut mid-word at the split.
    <ul className="flex h-5 min-w-0 flex-wrap content-start items-center gap-x-4 overflow-hidden whitespace-nowrap">
      {hints.map(hint => (
        // As tall as the list, so a wrapped hint starts fully below it instead of peeking in.
        <li key={`${hint.keys}:${hint.label}`} className="flex h-5 shrink-0 items-center gap-1.5">
          <kbd className="rounded-sm border border-border-default bg-background-default px-1 leading-4 text-text-default">{hint.keys}</kbd>
          <span>{hint.label}</span>
        </li>
      ))}
    </ul>
  );
}

function ShortcutsButton({
  helpKeys,
  onOpenShortcuts,
  className,
}: {
  helpKeys: string | undefined;
  onOpenShortcuts: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpenShortcuts}
      // Inset: the line clips what reaches past it.
      className={cn('-mr-1 flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-1 hover:text-text-default', FOCUS_RING_INSET_CLASS, className)}
    >
      {helpKeys ? <kbd className="rounded-sm border border-border-default bg-background-default px-1 leading-4 text-text-default">{helpKeys}</kbd> : null}
      <span>Shortcuts</span>
    </button>
  );
}

const HALF_DIM_CLASS = 'opacity-50 transition-opacity duration-200 motion-reduce:transition-none';

/**
 * A quiet line of the keys that matter where focus is, like a game's button prompts. They fade while
 * you type in a note and return when you pause, move the pointer, or reach for a modifier. What
 * plugins show at its end stays.
 */
export function KeyHintBar({
  actionContext,
  shortcuts,
  platform,
  characterShortcutsEnabled,
  leader,
  onOpenShortcuts,
  onRunCommand,
  splitStatusLine = false,
  sidebarWidth: suppliedSidebarWidth,
  sidebarPanelId,
  navigatorCollapsed = false,
  keyHintsVisible = true,
}: {
  actionContext: ElectronActionContext;
  /** While the leader menu is open, the bar shows its keys. */
  leader?: LeaderLevel | null;
  shortcuts: ShortcutOverrides | undefined;
  platform: string;
  characterShortcutsEnabled: boolean;
  onOpenShortcuts: () => void;
  /** Runs the command of a plugin's item. */
  onRunCommand: (commandId: ElectronActionId) => void;
  splitStatusLine?: boolean;
  sidebarWidth?: number;
  sidebarPanelId?: string;
  navigatorCollapsed?: boolean;
  keyHintsVisible?: boolean;
}) {
  const editorStatus = useEditorStatus();
  const { pointer: hoveredLink, cursor: caretLink } = useEditorLinks();
  const linkModifierHeld = useLinkModifierHeld(platform);
  const { statusItems } = usePluginContributions();
  const [context, setContext] = useState<KeyHintContext>('navigator');
  const [typing, setTyping] = useState(false);
  const [measuredSidebarWidth, setMeasuredSidebarWidth] = useState(0);

  useEffect(() => {
    if (!splitStatusLine || !sidebarPanelId) return undefined;
    const panel = document.getElementById(sidebarPanelId);
    if (!panel) return undefined;
    const measure = () => setMeasuredSidebarWidth(panel.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [splitStatusLine, sidebarPanelId, navigatorCollapsed]);

  const sidebarWidth = suppliedSidebarWidth ?? measuredSidebarWidth;

  useEffect(() => {
    let timer: number | undefined;
    const settle = () => { window.clearTimeout(timer); setTyping(false); };
    const focus = () => setContext(current => currentContext(current));
    const keydown = (event: KeyboardEvent) => {
      if (MODIFIERS.has(event.key) || event.metaKey || event.ctrlKey || event.altKey) { settle(); return; }
      if (!(event.target instanceof HTMLElement) || !editorAt(event.target)) return;
      setTyping(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTyping(false), TYPING_PAUSE_MS);
    };
    focus();
    document.addEventListener('focusin', focus);
    document.addEventListener('keydown', keydown, true);
    document.addEventListener('pointermove', settle);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('keydown', keydown, true);
      document.removeEventListener('pointermove', settle);
    };
  }, []);

  const leaderSpaceEnabled = leaderSpacePreference.use();
  const options = hintOptions(actionContext, shortcuts, platform, characterShortcutsEnabled, leaderSpaceEnabled);
  const helpKeys = getResolvedActionShortcut('show-keyboard-shortcuts', shortcuts, platform, characterShortcutsEnabled);
  const hints: KeyHint[] = leader
    ? [
      ...leader.items.slice(0, 6).map(item => ({ keys: item.key.toUpperCase(), label: item.label })),
      ...(leader.path.length ? [{ keys: '⌫', label: 'Back' }] : []),
      { keys: 'Esc', label: 'Close' },
    ]
    : getKeyHints(context, options);

  // Over a link in a note, the editor's keys give way to the click that opens it.
  const linkHint = hoveredLink && !leader ? getLinkOpenHint(platform) : null;
  // With the cursor in a link and Cmd/Ctrl held, the click joins the editor's keys, last.
  const caretLinkHint = keyHintsVisible && !linkHint && !leader && caretLink && linkModifierHeld && context === 'editor'
    ? getLinkOpenHint(platform)
    : null;
  const showSplit = splitStatusLine && !leader;
  const leftHints = keyHintsVisible ? getKeyHints('navigator', options) : [];
  const rightHints = keyHintsVisible ? (linkHint ? [linkHint] : getKeyHints('editor', options)) : [];
  const leftActive = isLeftContext(context);
  const splitStyle = showSplit && !navigatorCollapsed && sidebarWidth > 0
    // Less the bar's own 16px left padding, so the split lands on the sidebar's edge.
    ? ({ '--status-split': `${Math.max(0, Math.round(sidebarWidth) - 16)}px` } as CSSProperties)
    : undefined;

  const showKeys = keyHintsVisible || splitStatusLine;
  // Nothing to say.
  if (!showKeys && statusItems.length === 0) return null;

  // The split line holds still while typing: its text never changes, so it has nothing to hide.
  const fade = cn(
    'transition-opacity duration-300 motion-reduce:transition-none',
    typing && !leader && !showSplit && 'opacity-0',
  );

  return (
    <footer
      role="note"
      aria-label="Keys you can press"
      data-key-hint-context={leader ? 'leader' : context}
      data-split-status-line={showSplit ? 'true' : undefined}
      data-status-emphasis={showSplit ? (leftActive ? 'left' : 'right') : undefined}
      data-typing={typing && !leader ? 'true' : undefined}
      style={splitStyle}
      className={cn(
        // The bar sits under the card's 6px gap, so 6px of bottom padding puts the keys midway
        // between the card and the window edge.
        'flex h-8 shrink-0 items-center gap-4 overflow-hidden px-4 pb-1.5 text-2xs text-text-subtle',
        HACK_MODE_HIDDEN_CLASS,
      )}
    >
      {showSplit ? (
        <div className="flex min-w-0 flex-1 items-center overflow-hidden">
          {!navigatorCollapsed && sidebarWidth > 0 ? (
            <div
              data-testid="key-hint-half-left"
              className={cn(
                'flex min-w-0 w-(--status-split) shrink-0 items-center overflow-hidden',
                !leftActive && HALF_DIM_CLASS,
              )}
            >
              <HintList hints={leftHints} />
            </div>
          ) : null}
          <div
            data-testid="key-hint-half-right"
            className={cn(
              // Starts 16px past the sidebar's edge, as the left half starts 16px past the window's.
              'flex min-w-0 flex-1 items-center gap-4 overflow-hidden',
              !navigatorCollapsed && sidebarWidth > 0 && 'pl-4',
              leftActive && HALF_DIM_CLASS,
            )}
          >
            <EditorStatusText status={editorStatus} />
            <HintList hints={rightHints} />
            {hoveredLink && linkHint ? <LinkTarget url={hoveredLink} /> : null}
            {caretLink && caretLinkHint ? <CaretLinkHint hint={caretLinkHint} url={caretLink} /> : null}
          </div>
        </div>
      ) : showKeys ? (
        <ul data-testid="key-hints" className={cn('flex min-w-0 items-center gap-4 overflow-hidden whitespace-nowrap', !caretLinkHint && 'flex-1', fade)}>
          {(linkHint ? [linkHint] : hints).map(hint => (
            <li key={`${hint.keys}:${hint.label}`} className="flex shrink-0 items-center gap-1.5">
              <kbd className="rounded-sm border border-border-default bg-background-default px-1 leading-4 text-text-default">{hint.keys}</kbd>
              <span>{hint.label}</span>
            </li>
          ))}
          {hoveredLink && linkHint ? <li className="flex min-w-0 items-center"><LinkTarget url={hoveredLink} /></li> : null}
        </ul>
      ) : null}
      {!showSplit && showKeys && caretLink && caretLinkHint ? <CaretLinkHint hint={caretLinkHint} url={caretLink} /> : null}
      {/* Always the same place among the children, so an item goes on when the line changes around it. */}
      <PluginStatusItems items={statusItems} onRunCommand={onRunCommand} />
      {showKeys ? (
        <ShortcutsButton
          helpKeys={helpKeys}
          onOpenShortcuts={onOpenShortcuts}
          className={showSplit ? cn(leftActive && HALF_DIM_CLASS) : fade}
        />
      ) : null}
    </footer>
  );
}
