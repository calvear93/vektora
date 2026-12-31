import { type EditorBridge } from './ipc.model.ts';

type Seen = Parameters<EditorBridge['seen']>[1];

/** What the preview lets a check do: connect a Claude, and see what it was told. */
interface EditorPreview {
	__vektoraEditorConnects?: (paneId?: string) => void;
	__vektoraEditorSeen?: Record<string, Seen>;
}

/**
 * The app as the editor of Claude, for the preview: nobody connects until a check does.
 *
 * @param lastPane - gives the pane of the last terminal that was opened
 *
 * @returns the bridge
 */
export const createDemoEditor = (
	lastPane: () => string | undefined,
): EditorBridge => {
	const preview = globalThis as EditorPreview;
	const handlers = new Set<(panes: string[]) => void>();
	const panes = new Set<string>();

	preview.__vektoraEditorSeen = {};
	preview.__vektoraEditorConnects = (paneId = lastPane() ?? '') => {
		panes.add(paneId);
		for (const handler of handlers) handler([...panes]);
	};

	return {
		connected: () => Promise.resolve([...panes]),
		onChanged: (handler) => {
			handlers.add(handler);

			return Promise.resolve(() => handlers.delete(handler));
		},
		seen: (readers, seen) => {
			const told = readers.filter(
				({ folder }) =>
					seen &&
					seen.path.startsWith(`${folder}/`) &&
					!/\/\.env/u.test(seen.path),
			);

			for (const reader of readers)
				preview.__vektoraEditorSeen![reader.paneId] = told.includes(
					reader,
				)
					? seen
					: null;

			return Promise.resolve(told.map(({ paneId }) => paneId));
		},
	};
};
