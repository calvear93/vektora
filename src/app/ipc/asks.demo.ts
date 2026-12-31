import { type Ask, type AskAnswer, type AsksBridge } from './ipc.model.ts';
import { isProposal, twinOf } from '../features/claude/editor/editor.model.ts';

/** What the preview lets a check do: have Claude ask, and see what it was told. */
interface AsksPreview {
	__vektoraClaudeTold?: Array<{ id: string; answer: AskAnswer }>;
	__vektoraClaudeAsks?: (ask: Partial<Ask>) => string;
	__vektoraClaudeGone?: (id: string) => void;
}

/**
 * What Claude asks, for the preview: nothing until a check asks for it.
 *
 * @param lastPane - gives the pane of the last terminal that was opened
 *
 * @returns the bridge
 */
export const createDemoAsks = (
	lastPane: () => string | undefined,
): AsksBridge => {
	const preview = globalThis as AsksPreview;
	const handlers = new Set<() => void>();
	let asks: Ask[] = [];
	let count = 0;
	const change = (next: Ask[]) => {
		asks = next;
		for (const handler of handlers) handler();
	};

	preview.__vektoraClaudeTold = [];
	preview.__vektoraClaudeAsks = (ask) => {
		const id = `ask-${++count}`;

		change([
			...asks,
			{
				paneId: lastPane() ?? '',
				agent: '',
				cwd: '~/projects/api',
				input: {},
				since: Date.now(),
				suggestions: [],
				tool: 'Bash',
				...ask,
				id,
			},
		]);

		return id;
	};
	preview.__vektoraClaudeGone = (id) =>
		change(asks.filter((ask) => ask.id !== id));

	return {
		list: () => Promise.resolve(asks),
		answer: (id, answer) => {
			const answered = asks.find((ask) => ask.id === id);

			if (answered) {
				// as the core does: an edit is over with its permission or its differences
				const isLeft =
					answer.kind === 'release' && isProposal(answered);
				const twin = isLeft ? undefined : twinOf(asks, answered);

				preview.__vektoraClaudeTold?.push({ id, answer });
				change(asks.filter((ask) => ask !== answered && ask !== twin));
			}

			return Promise.resolve(answered !== undefined);
		},
		onChanged: (handler) => {
			handlers.add(handler);

			return Promise.resolve(() => handlers.delete(handler));
		},
	};
};
