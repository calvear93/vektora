import { highlightCode } from '@lezer/highlight';
import { languageOfName, loadLanguage } from '../language.model.ts';
import { partHighlighter } from '../syntax.parts.ts';
import { readMarks } from './markdown.html.ts';

/** What the buttons of a block of code say. */
export interface CodeLabels {
	copied: string;
	copy: string;
}

/** How long a button says that it copied. */
const COPIED_FOR = 1600;

/** A piece of code in one colour: the classes its grammar gives it, and its text. */
interface Piece {
	classes: string;
	text: string;
}

/** The lines of a code, in pieces of one colour; of one piece when it has no grammar. */
const readPieces = async (code: string, name: string): Promise<Piece[][]> => {
	const id = languageOfName(name);
	const language = id ? await loadLanguage(id).catch(() => null) : null;

	if (!language)
		return code.split('\n').map((text) => [{ classes: '', text }]);

	const lines: Piece[][] = [[]];

	highlightCode(
		code,
		language.language.parser.parse(code),
		partHighlighter,
		(text, classes) => lines.at(-1)?.push({ classes, text }),
		() => lines.push([]),
	);

	return lines;
};

const pieceNode = ({ classes, text }: Piece) => {
	if (!classes) return document.createTextNode(text);

	const span = document.createElement('span');

	span.className = classes;
	span.textContent = text;

	return span;
};

/** What a line of a list of changes is, by how it starts. */
const changeOf = (text: string) => {
	if (/^\+(?!\+\+ )/u.test(text)) return 'added';

	return /^-(?!-- )/u.test(text) ? 'removed' : undefined;
};

/**
 * Colours a block of code with the grammar it names, and gives its lines what the
 * block says of them: a number, or a mark.
 *
 * @param block - the `code` element
 * @param name - the language the block names
 * @param isCurrent - whether the page is still the one the block is of
 */
export const colourCode = async (
	block: HTMLElement,
	name: string,
	isCurrent: () => boolean,
) => {
	const pre = block.closest('pre');
	const { marks = '', start } = pre?.dataset ?? {};
	const hasLines = Boolean(marks || start) || name === 'diff';

	if (!hasLines && !languageOfName(name)) return;

	const code = block.textContent;
	const lines = await readPieces(code, name);

	if (!isCurrent()) return;

	const isMarked = readMarks(marks);
	const out = document.createDocumentFragment();

	// the code ends with its line: there is no other one after it
	if (code.endsWith('\n')) lines.pop();

	for (const [index, pieces] of lines.entries()) {
		const nodes = [
			...pieces.map((piece) => pieceNode(piece)),
			document.createTextNode('\n'),
		];

		if (!hasLines) {
			out.append(...nodes);
			continue;
		}

		const line = document.createElement('span');
		const text = pieces.map((piece) => piece.text).join('');
		const change = name === 'diff' ? changeOf(text) : undefined;

		line.dataset.codeLine = '';
		if (start) line.dataset.number = String(Number(start) + index);
		if (change) line.dataset.mark = change;
		else if (isMarked(index + 1)) line.dataset.mark = 'marked';
		line.append(...nodes);
		out.append(line);
	}

	block.replaceChildren(out);
};

/**
 * Puts a block of code in a frame that says what it is, with a button that copies it.
 *
 * @param block - the `code` element
 * @param name - the language the block names
 * @param labels - what the button says
 */
export const frameCode = (
	block: HTMLElement,
	name: string,
	labels: CodeLabels,
) => {
	const pre = block.closest('pre');

	if (!pre) return;

	const frame = document.createElement('figure');
	const head = document.createElement('figcaption');
	const title = document.createElement('span');
	const copy = document.createElement('button');
	const code = block.textContent.replace(/\n$/u, '');
	let timer: ReturnType<typeof setTimeout> | undefined;

	frame.dataset.codeFrame = '';
	title.textContent = pre.dataset.title ?? name;
	copy.type = 'button';
	copy.textContent = labels.copy;
	copy.addEventListener('click', () => {
		void (async () => {
			try {
				await navigator.clipboard.writeText(code);
			} catch {
				return;
			}

			copy.textContent = labels.copied;
			clearTimeout(timer);
			timer = setTimeout(() => {
				copy.textContent = labels.copy;
			}, COPIED_FOR);
		})();
	});
	head.append(title, copy);
	if (pre.dataset.line) frame.dataset.line = pre.dataset.line;
	pre.replaceWith(frame);
	frame.append(head, pre);
};
