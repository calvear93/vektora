import { atom } from 'jotai';
import { type Ask, type AskAnswer } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import {
	agentActivityAtom,
	agentDetailAtom,
	agentStateAtom,
	askedToolAtom,
	claudeScreenAtom,
	type ScreenTold,
} from '../../agents/agents.store.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { askKind } from './ask.model.ts';
import { isProposal, twinOf } from '../editor/editor.model.ts';
import { type PlanMark } from './review/plan-review.model.ts';

/** What Claude asks in every terminal of the app, the oldest first. */
export const allAsksAtom = atom<Ask[]>([]);

/** Everything asked in this window: a terminal is in one window at a time. */
export const windowAsksAtom = atom((get) => {
	const asks = get(allAsksAtom);

	if (asks.length === 0) return asks;

	const panes = new Set(
		get(workspaceAtom).tabs.flatMap((tab) => tab.panes.map(({ id }) => id)),
	);

	return asks.filter(({ paneId }) => panes.has(paneId));
});

/**
 * What waits for the person in this window, once each: an edit whose permission has a card
 * is not told again for its differences, which open from that card.
 */
export const asksAtom = atom((get) => {
	const asks = get(windowAsksAtom);

	return asks.filter((ask) => !isProposal(ask) || !twinOf(asks, ask));
});

/** The panes whose card is folded, by the id of what is asked. */
export const foldedAsksAtom = atom<ReadonlySet<string>>(new Set<string>());

/** What the person chose of a question: options, and words of their own. */
export interface Choice {
	chosen: string[];
	own: string;
	/** What its field says: kept while an option takes its place. */
	written?: string;
}

/**
 * What a choice answers, as Claude is told it.
 *
 * @param choice - what was chosen; nothing before the person did
 *
 * @returns the answer; empty while there is none
 */
export const saidOf = (choice: Choice | undefined) =>
	[...(choice?.chosen ?? []), choice?.own.trim()].filter(Boolean).join(', ');

/** What is being answered to the questions of an ask: the choices, and the one in sight. */
export interface Answering {
	choices: Choice[];
	step: number;
	/** What is written of what a plan lacks. */
	note?: string;
	/** What was corrected of a plan. */
	marks?: PlanMark[];
	/** What is written to say no; nothing while it is not being said. */
	refusal?: string;
}

/**
 * What the person has answered so far to each ask with questions, by its id. Kept out
 * of its card: going to another tab and back does not lose it.
 */
export const answeringAtom = atom<Readonly<Record<string, Answering>>>({});

/** The ask the keyboard goes to, once its card is drawn. */
export const askedFocusAtom = atom<string | null>(null);

/** How long after an answer another one is not taken. */
const SETTLES = 350;

/** When the person answered last. */
let answeredAt = Number.NEGATIVE_INFINITY;

/**
 * Gives Claude the answer of the person. The second press of a double one is not taken:
 * what comes to be under it is another ask. Its card goes at once; one that does not wait
 * any more was answered in the terminal, or its session is gone.
 */
export const answerAskAtom = atom(
	null,
	async (get, set, { id, answer }: { id: string; answer: AskAnswer }) => {
		const ask = get(allAsksAtom).find((known) => known.id === id);

		if (!ask) return false;
		if (answer.kind !== 'release') {
			if (performance.now() - answeredAt < SETTLES) return false;

			answeredAt = performance.now();
		}

		const twin = twinOf(get(allAsksAtom), ask);
		// the differences may be left, and the permission goes on waiting in its card
		const isOver = answer.kind !== 'release' || !isProposal(ask);

		set(
			allAsksAtom,
			get(allAsksAtom).filter(
				(known) => known.id !== id && !(isOver && known === twin),
			),
		);

		if (id in get(answeringAtom))
			set(
				answeringAtom,
				Object.fromEntries(
					Object.entries(get(answeringAtom)).filter(
						([asked]) => asked !== id,
					),
				),
			);

		const isTaken = await ipc()
			.asks.answer(id, answer)
			.catch(() => false);

		// in the terminal it goes on waiting; anywhere else, Claude goes on
		if (
			isTaken &&
			answer.kind !== 'release' &&
			!get(allAsksAtom).some(({ paneId }) => paneId === ask.paneId)
		) {
			const pane = get(workspaceAtom)
				.tabs.flatMap(({ panes }) => panes)
				.find((known) => known.id === ask.paneId);

			const agentId = pane?.agent?.id ?? ask.paneId;

			// Claude does not tell again the tool it was allowed. That of an agent can be
			// known after what it asks: then it is what it is at now
			const tool =
				get(agentActivityAtom)[agentId] === 'working'
					? get(agentDetailAtom)[agentId]
					: get(askedToolAtom)[agentId];

			set(agentStateAtom, {
				id: agentId,
				detail: answer.kind === 'allow' ? tool : undefined,
				state: 'working',
			});
		}

		return isTaken;
	},
);

/** What the person began to answer in its terminal, by its id. */
const leftThereAtom = atom<readonly string[]>([]);

/**
 * Leaves something Claude asks to its terminal: its card is folded, and goes on waiting.
 * What is answered in it counts, however far the terminal got.
 */
export const leaveThereAtom = atom(null, (get, set, id: string) => {
	const known = new Set(get(allAsksAtom).map((ask) => ask.id));

	set(leftThereAtom, [
		...get(leftThereAtom).filter((left) => left !== id && known.has(left)),
		id,
	]);
	set(foldedAsksAtom, (folded) => new Set([...folded, id]));
});

/**
 * Leaves to a terminal the oldest thing Claude asks in it: the person started to answer
 * there, and that is the one its screen shows. What Claude asks the app to do is not on
 * that screen: its card is the only place to answer it, and it stays.
 */
export const answeredThereAtom = atom(null, (get, set, paneId: string) => {
	const left = get(leftThereAtom);
	const ask = get(allAsksAtom).find(
		(known) =>
			known.paneId === paneId &&
			askKind(known) !== 'app' &&
			!(isProposal(known) && twinOf(get(allAsksAtom), known)) &&
			!left.includes(known.id),
	);

	if (ask) set(leaveThereAtom, ask.id);
});

/**
 * Lets go of what was answered in a terminal, once its screen asks nothing more: Claude
 * does not say so to who asked it for the card.
 */
export const askedNoMoreAtom = atom(null, (get, set, paneId: string) => {
	const left = get(leftThereAtom);

	if (left.length === 0) return;

	for (const { id, paneId: of } of get(allAsksAtom))
		if (of === paneId && left.includes(id))
			void set(answerAskAtom, { id, answer: { kind: 'release' } });
});

/**
 * Whether something Claude asks in a pane waits for an answer. Its screen shows it a moment
 * after the app knows, and looks at rest until then: it is not believed meanwhile.
 */
export const isAskedAtom = atom(
	(get) => (paneId: string) =>
		get(allAsksAtom).some((known) => known.paneId === paneId),
);

/**
 * What the screen of a Claude says it is at, told to who keeps it: what was answered there
 * is let go of, and it does not rest while something is asked.
 */
export const screenToldAtom = atom(
	null,
	(get, set, { isOpened, ...told }: ScreenTold & { isOpened: boolean }) => {
		if (told.state !== 'waiting') set(askedNoMoreAtom, told.paneId);
		// an agent of the app tells what it is at through its hooks
		if (!isOpened) return;
		if (told.state === 'idle' && get(isAskedAtom)(told.paneId)) return;

		set(claudeScreenAtom, told);
	},
);
