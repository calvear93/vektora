import { useEffect, useState } from 'react';
import { type RegexWork } from './regex.model.ts';
import { runIn } from './regex.client.ts';
import { type RegexAnswer } from './regex.run.ts';

/** How long the writing rests before the expression is run, in milliseconds. */
const REST = 120;

/** What an engine said, and of which text: what is drawn is of that one. */
export interface RegexRun {
	answer: RegexAnswer;
	pattern: string;
	text: string;
}

/**
 * Runs an expression as it is written. What was found stays until there is something new,
 * and what is asked for meanwhile ends what was running.
 *
 * @param work - the expression, with its texts
 *
 * @returns what was found; nothing with no expression
 */
export const useRegexRun = ({
	cases,
	engine,
	flags,
	pattern,
	text,
}: RegexWork) => {
	const [run, setRun] = useState<RegexRun>();
	// the same texts are the same question, whoever has the list
	const asked = JSON.stringify(cases.map((one) => one.text));

	useEffect(() => {
		if (!pattern) return;

		const over = new AbortController();
		const timer = setTimeout(async () => {
			const answer = await runIn(
				engine,
				{
					cases: JSON.parse(asked) as string[],
					flags,
					pattern,
					text,
				},
				over.signal,
			);

			if (!over.signal.aborted) setRun({ answer, pattern, text });
		}, REST);

		return () => {
			clearTimeout(timer);
			over.abort();
		};
	}, [asked, engine, flags, pattern, text]);

	return pattern ? run : undefined;
};
