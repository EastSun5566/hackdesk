import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useInsertionEffect, useLayoutEffect, useRef } from 'react';

import type { MarkdownFieldHandle, MarkdownFieldProps } from './api';
import { markdownFieldExtensions } from './markdown-field';

function contentAttributes({ label, invalid, describedBy }: Pick<MarkdownFieldProps, 'label' | 'invalid' | 'describedBy'>) {
  const attributes: Record<string, string> = {
    'aria-label': label,
    'aria-multiline': 'true',
    role: 'textbox',
  };
  if (invalid) attributes['aria-invalid'] = 'true';
  if (describedBy) attributes['aria-describedby'] = describedBy;
  return EditorView.contentAttributes.of(attributes);
}

function editable(disabled: boolean) {
  return [EditorView.editable.of(!disabled), EditorState.readOnly.of(disabled)];
}

/** A small Markdown editor for a form. */
export const MarkdownField = forwardRef<MarkdownFieldHandle, MarkdownFieldProps>(function MarkdownField(props, ref) {
  const { value, label, disabled = false, invalid = false, describedBy } = props;
  const parentRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latest = useRef(props);
  useInsertionEffect(() => {
    latest.current = props;
  });
  const compartments = useRef({ attributes: new Compartment(), editable: new Compartment() });

  const createState = useCallback((doc: string) => EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [
      markdownFieldExtensions({
        placeholderText: latest.current.placeholder,
        onSubmit: () => latest.current.onSubmit(),
      }),
      compartments.current.attributes.of(contentAttributes(latest.current)),
      compartments.current.editable.of(editable(latest.current.disabled ?? false)),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) latest.current.onChange(update.state.doc.toString());
      }),
    ],
  }), [latest]);

  useLayoutEffect(() => {
    const view = new EditorView({ state: createState(latest.current.value), parent: parentRef.current! });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The view is created once (both are stable); later props reach it through the effects below.
  }, [createState, latest]);

  // Text replaced from outside, such as when the form was sent, starts a fresh state, so undo can't bring back
  // what was there.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      view.setState(createState(value));
    }
  }, [createState, value]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: [
        compartments.current.attributes.reconfigure(contentAttributes({ label, invalid, describedBy })),
        compartments.current.editable.reconfigure(editable(disabled)),
      ],
    });
  }, [label, invalid, describedBy, disabled]);

  useImperativeHandle(ref, () => ({
    focus: () => viewRef.current?.focus(),
  }), []);

  return <div ref={parentRef} className="min-h-0 flex-1 overflow-hidden" />;
});
