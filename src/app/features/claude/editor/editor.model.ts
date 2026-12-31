import { type Ask } from '../../../ipc/ipc.model.ts';
import { APP_PREFIX } from '../asks/ask.model.ts';

/** How an edit on show among the differences is asked. */
export const PROPOSAL = `${APP_PREFIX}proposal`;

/** The pane the edits of a terminal are looked at in. */
export const proposalPaneOf = (paneId: string) => `proposal:${paneId}`;

/** An edit Claude wants to make, before it is written. */
export interface Proposal {
	after: string;
	before: string;
	path: string;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Whether what is asked is an edit on show among the differences. */
export const isProposal = ({ tool }: Pick<Ask, 'tool'>) => tool === PROPOSAL;

const comparable = (path: string) => path.replaceAll('\\', '/').toLowerCase();

const editedOf = (ask: Ask) => {
	if (isProposal(ask)) return comparable(text(ask.input.path));

	return ['Edit', 'MultiEdit', 'Write'].includes(ask.tool)
		? comparable(text(ask.input.file_path))
		: '';
};

/**
 * The other ask of the same edit: Claude asks for the permission and shows the differences
 * at once, and the first answer to either is the one that counts.
 *
 * @param asks - what waits
 * @param ask - the permission, or the differences
 *
 * @returns the other one; nothing when it is alone
 */
export const twinOf = (asks: readonly Ask[], ask: Ask) => {
	const path = editedOf(ask);

	if (!path) return undefined;

	return asks.find(
		(other) =>
			other.paneId === ask.paneId &&
			isProposal(other) !== isProposal(ask) &&
			editedOf(other) === path,
	);
};

/**
 * The edit of an ask.
 *
 * @param ask - the ask
 *
 * @returns the edit
 */
export const proposalOf = ({ input }: Ask): Proposal => ({
	after: text(input.after),
	before: text(input.before),
	path: text(input.path),
});

/**
 * The text to write: an editor ends its lines in one way, and the file may have another.
 *
 * @param typed - the text of the editor
 * @param after - the text Claude gave
 *
 * @returns the text; nothing when the person changed nothing
 */
export const corrected = (typed: string, after: string) => {
	if (typed === after.replaceAll(/\r\n?/gu, '\n')) return undefined;

	return after.includes('\r\n') ? typed.replaceAll('\n', '\r\n') : typed;
};

/** What the person has chosen in the file they look at. */
export interface SeenDocument {
	path: string;
	/** Where what is selected starts and ends: line and column, from 0. */
	end: [number, number];
	start: [number, number];
	/** What is selected; empty when nothing is. */
	text: string;
}

/**
 * How many lines are selected.
 *
 * @param seen - what the person looks at
 *
 * @returns the lines; 0 when nothing is
 */
export const linesOf = ({ end, start, text: chosen }: SeenDocument) =>
	chosen === '' ? 0 : end[0] - start[0] + 1;
