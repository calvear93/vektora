import { type SaidOnScreen } from './claude-screen.model.ts';
import {
	type AgentSession,
	type ProviderProfile,
} from '../../../ipc/ipc.model.ts';

/** What the bar under an agent can change in its session, by what its tool takes. */
export interface LiveControls {
	actions: string[];
	efforts: string[];
	hasEffort: boolean;
	hasFast: boolean;
	hasMode: boolean;
	hasModel: boolean;
	models: string[];
}

/**
 * What can be changed in a session of a tool while it is open.
 *
 * @param profile - the tool
 *
 * @returns its controls; nothing for a tool that takes none
 */
export const liveControls = (
	profile: ProviderProfile | undefined,
): LiveControls | null => {
	if (!profile) return null;

	const controls = {
		actions: profile.liveActions.filter((action) => action.trim()),
		efforts: profile.efforts,
		hasFast: profile.liveFast.includes('{fast}'),
		hasMode: profile.liveModeKeys !== '',
		models: profile.models,
		hasEffort:
			profile.liveEffort.includes('{effort}') &&
			profile.efforts.length > 0,
		hasModel:
			profile.liveModel.includes('{model}') && profile.models.length > 0,
	};
	const { actions, hasEffort, hasFast, hasMode, hasModel } = controls;

	return hasModel || hasEffort || hasFast || hasMode || actions.length > 0
		? controls
		: null;
};

/** Whether a word can be typed as part of a command: no space, nothing to escape. */
const isWord = (word: string) => /^[\w\-.[\]]+$/u.test(word);

/**
 * The line that changes something in a session.
 *
 * @param template - what the tool takes, with its place for the value
 * @param place - the place (`{model}`)
 * @param value - the value
 *
 * @returns the line; nothing for a value that is not a plain word
 */
export const liveLine = (template: string, place: string, value: string) =>
	isWord(value) && template.includes(place)
		? template.replace(place, value)
		: undefined;

/**
 * The model of the list a session runs, by the name its tool tells: a tool names
 * `claude-sonnet-5-6` what the person chose as `sonnet`.
 *
 * @param models - the models offered
 * @param told - the name the tool tells
 *
 * @returns the model of the list; nothing when it is none of them
 */
export const modelOf = (
	models: readonly string[],
	told: string | undefined,
) => {
	const name = told?.toLowerCase() ?? '';

	return (
		models.find((model) => model.toLowerCase() === name) ??
		// the longest first: `opus[1m]` before `opus`
		[...models]
			.sort((one, other) => other.length - one.length)
			.find((model) => name.includes(model.toLowerCase()))
	);
};

/**
 * What is known of a session after something was typed to change it: the tool
 * tells it again only with its next turn.
 *
 * @param session - what was known
 * @param id - the agent
 * @param change - what was changed
 *
 * @returns what is known now
 */
export const changed = (
	session: AgentSession | undefined,
	id: string,
	change: Partial<Omit<AgentSession, 'id'>>,
): AgentSession => ({
	effort: '',
	mode: '',
	model: '',
	...session,
	...change,
	id,
});

/**
 * The model, or the effort, to take from what the screen says, if any. What says it stays
 * on the screen for a while: taken once, the same words are not taken again, so that they
 * do not undo what the person chose after them. What is said with no such words is so now.
 *
 * @param known - what the session is known to run with, by its name or its whole id
 * @param seen - what the screen says now
 * @param taken - the words that were taken last
 *
 * @returns what to take; nothing when there is none, or it was taken already
 */
export const toTake = (
	known: string | undefined,
	seen: SaidOnScreen | undefined,
	taken: string | undefined,
) => {
	if (!seen || (seen.said && seen.said === taken)) return undefined;

	// `claude-opus-5-6` is opus already
	const isKnown = (known ?? '')
		.toLowerCase()
		.split(/[^a-z]+/u)
		.includes(seen.value);

	return isKnown ? undefined : seen.value;
};
