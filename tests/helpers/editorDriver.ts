export interface CmView {
  state: { doc: { length: number }; selection: { main: { from: number; to: number } } };
  dispatch: (spec: Record<string, unknown>) => void;
  focus: () => void;
}

/** CodeMirror is contenteditable: drive it through its own API, not fireEvent. */
export function cmView(container: HTMLElement): CmView {
  const host = container.querySelector('.codemirror-host') as unknown as { __cmView?: CmView };
  if (!host?.__cmView) throw new Error('CodeMirror view not mounted');
  return host.__cmView;
}

/** Replace the whole document and wait past the debounced text mirror. */
export async function typeInto(container: HTMLElement, text: string, settle = 350) {
  const view = cmView(container);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  await new Promise((resolve) => setTimeout(resolve, settle));
}

export async function selectRange(container: HTMLElement, from: number, to: number) {
  const view = cmView(container);
  view.dispatch({ selection: { anchor: from, head: to } });
  await new Promise((resolve) => setTimeout(resolve, 30));
}
