/** How the body of an answer is seen. */
export type Look = 'preview' | 'raw' | 'table' | 'text' | 'tree';

/** How the view of a body is named when it is of a kind, by the file it would be. */
const KINDS: Record<string, string | undefined> = {
	'response.html': 'HTML',
	'response.json': 'JSON',
	'response.xml': 'XML',
};

/** What is known of a body to say how it can be seen. */
export interface BodyTraits {
	/** Whether it reads as a list of rows. */
	hasTable: boolean;
	/** Whether it is JSON with branches to open. */
	hasTree: boolean;
	isImage: boolean;
	/** The file it would be, by what the answer says it is: `response.json`. */
	name: string;
}

/**
 * The views a body can be seen in, the one it opens in first. A body of a kind (JSON,
 * HTML, XML) opens set out as that kind, and its view is named after it; the text as it
 * came is the last one. A plain text is already as it came: it is offered once.
 *
 * @param traits - what is known of the body
 *
 * @returns the views, and how the one of its kind is named (none for a plain text)
 */
export const looksOf = ({
	hasTable,
	hasTree,
	isImage,
	name,
}: BodyTraits): { kind: string | undefined; looks: Look[] } => {
	if (isImage) return { kind: undefined, looks: ['preview'] };

	const kind = KINDS[name];

	return {
		kind,
		looks: [
			...(name === 'response.html' ? (['preview'] as const) : []),
			'text',
			...(hasTree ? (['tree'] as const) : []),
			...(hasTable ? (['table'] as const) : []),
			...(kind ? (['raw'] as const) : []),
		],
	};
};
