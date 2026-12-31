import { type Extension } from '@codemirror/state';
import { mermaidProblem } from '../mermaid/mermaid.model.ts';
import { problemMarks, type TextProblem } from './problems.look.ts';

const problemsOf = async (text: string): Promise<TextProblem[]> => {
	if (text.trim() === '') return [];

	const { default: mermaid } = await import('mermaid');

	try {
		await mermaid.parse(text);

		return [];
	} catch (error) {
		const { from, message, to } = mermaidProblem(error, text);

		return [{ from, message, to }];
	}
};

/** What the editor knows of Mermaid: what is wrong, on its line. */
export const mermaidAids: Extension = problemMarks(problemsOf);
