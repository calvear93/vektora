import { type JsonObject, objectOf, plain, textOf } from './notebook.json.ts';

/** What a cell gave, as it is shown. */
export type Output =
	| { html: string; kind: 'html' }
	| { kind: 'image'; src: string }
	| { kind: 'latex' | 'markdown'; text: string }
	| { kind: 'none' }
	| { kind: 'scripted'; text: string }
	| { kind: 'text'; text: string; tone?: 'error' };

/** The pictures that are shown, by how the web calls them. */
const PICTURES = [
	'image/svg+xml',
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp',
	'image/bmp',
] as const;

/** What needs a program of the notebook to be drawn: it is said, and never run. */
const isScripted = (type: string) =>
	type === 'application/javascript' ||
	type === 'application/vnd.jupyter.widget-view+json' ||
	/^application\/vnd\.(?:bokehjs|holoviews|plotly|vega)/u.test(type);

const pictureOf = (type: string, text: string) =>
	type === 'image/svg+xml'
		? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
		: `data:${type};base64,${text.replaceAll(/\s/gu, '')}`;

/** Whether a page is nothing until its programs draw it. */
const isEmptyPage = (html: string) => {
	const { body, scripts } = new DOMParser().parseFromString(
		html,
		'text/html',
	);

	if (scripts.length === 0) return false;

	for (const element of body.querySelectorAll('script, style'))
		element.remove();

	return !body.textContent.trim() && !body.querySelector('img, svg, table');
};

/** Of the ways something can be shown, the one that says most and runs nothing. */
const richest = (data: JsonObject): Output => {
	const types = Object.keys(data);
	const text = textOf(data['text/plain']);
	const picture = PICTURES.find((type) => data[type] !== undefined);

	if (picture)
		return {
			kind: 'image',
			src: pictureOf(picture, textOf(data[picture])),
		};
	if (types.some(isScripted)) return { kind: 'scripted', text };
	if (data['text/latex'] !== undefined)
		return { kind: 'latex', text: textOf(data['text/latex']) };
	if (data['text/markdown'] !== undefined)
		return { kind: 'markdown', text: textOf(data['text/markdown']) };

	if (data['text/html'] !== undefined) {
		const html = textOf(data['text/html']);

		return isEmptyPage(html)
			? { kind: 'scripted', text }
			: { html, kind: 'html' };
	}

	const json = types.find((type) =>
		/^application\/(?:.*\+)?json$/u.test(type),
	);

	if (json)
		return {
			kind: 'text',
			text: JSON.stringify(plain(data[json]), undefined, 2),
		};

	return text ? { kind: 'text', text } : { kind: 'none' };
};

/**
 * How an output of a cell is shown.
 *
 * @param output - the output, as the file keeps it
 *
 * @returns what to draw
 */
export const readOutput = (output: JsonObject): Output => {
	const type = textOf(output.output_type);

	if (type === 'stream')
		return {
			kind: 'text',
			text: textOf(output.text),
			...(textOf(output.name) === 'stderr' && { tone: 'error' }),
		};
	if (type === 'error') {
		const trace = plain(output.traceback);
		const lines = Array.isArray(trace) ? trace.map(textOf) : [];

		return {
			kind: 'text',
			tone: 'error',
			text:
				lines.join('\n') ||
				[textOf(output.ename), textOf(output.evalue)]
					.filter(Boolean)
					.join(': '),
		};
	}

	return richest(objectOf(output.data));
};

/** How many lines, and characters, of an output are shown before it is asked for. */
const LINES = 200;
const CHARACTERS = 50_000;

/**
 * The start of a long text.
 *
 * @param text - the text
 *
 * @returns what is shown of it, and how many lines are left out; none when all of it is
 */
export const foldText = (text: string) => {
	let end = -1;

	for (let line = 0; line < LINES; line += 1) {
		end = text.indexOf('\n', end + 1);
		if (end === -1) break;
	}

	const cut = Math.min(
		end === -1 ? text.length : end,
		text.length > CHARACTERS ? CHARACTERS : text.length,
	);

	return {
		text: text.slice(0, cut),
		hidden:
			cut < text.length
				? Math.max(1, text.slice(cut).trimEnd().split('\n').length - 1)
				: 0,
	};
};
