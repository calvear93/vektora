import { atom } from 'jotai';
import { type ClaudeSurvey } from './claude-survey.model.ts';

/** What Claude asks of itself in each terminal, by its pane. */
export const surveysAtom = atom<Record<string, ClaudeSurvey>>({});

/** Tells what Claude asks in a terminal, or that it does not any more. */
export const tellSurveyAtom = atom(
	null,
	(
		get,
		set,
		{ paneId, survey }: { paneId: string; survey?: ClaudeSurvey },
	) => {
		const { [paneId]: _gone, ...others } = get(surveysAtom);

		set(surveysAtom, survey ? { ...others, [paneId]: survey } : others);
	},
);
