import { type JsxScope, type JsxValue, valueOf } from './jsx.reader.ts';
import {
	attributes,
	codeHtml,
	element,
	escapeHtml,
	foldHtml,
	noteHtml,
	type NoteKind,
	noteKind,
} from './markdown.html.ts';

/** An element of a page of MDX, with what is inside it already made. */
export interface Component {
	/** What is between its tags, as HTML. */
	body: string;
	/** The same, as it was written. */
	inside: string;
	isInline: boolean;
	name: string;
	props: Readonly<Record<string, JsxValue>>;
	scope: JsxScope;
}

type Draw = (
	component: Component,
	prop: (...names: string[]) => string,
) => string;

/** The components that are a note, whatever their properties say. */
const NOTES = new Set([
	'admonition',
	'alert',
	'aside',
	'banner',
	'callout',
	'caution',
	'check',
	'danger',
	'hint',
	'important',
	'info',
	'note',
	'success',
	'tip',
	'warning',
]);

const note: Draw = ({ body, name }, prop) => {
	const kind: NoteKind =
		noteKind(prop('type', 'variant', 'kind', 'intent', 'severity')) ??
		noteKind(name) ??
		'note';
	const title = prop('title', 'heading');

	return noteHtml({ body, kind, title: title && escapeHtml(title) });
};

const box =
	(kind: string): Draw =>
	({ body }) =>
		`<div data-${kind}="">${body}</div>\n`;

const fold: Draw = ({ body, props }, prop) =>
	foldHtml(
		escapeHtml(prop('title', 'label', 'summary', 'header', 'question')),
		body,
		'defaultOpen' in props || 'open' in props,
	);

const card: Draw = ({ body }, prop) => {
	const title = escapeHtml(prop('title', 'label', 'name'));
	const href = prop('href', 'to', 'url', 'link');
	const about = escapeHtml(prop('description', 'subtitle'));

	const head = href ? element('a', { href }, title) : title;
	const parts = [
		title && element('p', { 'data-card-title': true }, head),
		about && element('p', {}, about),
		body,
	];

	return `${element('div', { 'data-card': true }, parts.join(''))}\n`;
};

const tab: Draw = ({ body }, prop) =>
	`<div${attributes({ 'data-tab': prop('label', 'title', 'name', 'value') })}>${body}</div>\n`;

const image: Draw = (_, prop) =>
	`<img${attributes({
		alt: prop('alt', 'title'),
		height: prop('height') || undefined,
		src: prop('src', 'source'),
		width: prop('width') || undefined,
	})}>`;

const link: Draw = ({ body }, prop) =>
	`<a${attributes({ href: prop('href', 'to') })}>${body}</a>`;

const code: Draw = ({ inside }, prop) =>
	codeHtml(
		prop('code', 'children') || inside.trimEnd().replace(/^\s*\n/u, ''),
		`${prop('language', 'lang') || 'text'} title="${prop('title', 'filename').replaceAll('"', '')}"`,
	);

const mermaid: Draw = ({ inside }, prop) =>
	codeHtml(
		prop('chart', 'code', 'value') ||
			inside.replaceAll(/^\s*\{`|`\}\s*$/gu, ''),
		'mermaid',
	);

/** The components pages use most, by their name in lower case. */
const KNOWN: Readonly<Record<string, Draw>> = {
	a: link,
	accordion: fold,
	accordiongroup: box('group'),
	accordionitem: fold,
	badge: ({ body }, prop) =>
		`<span data-badge="">${body || escapeHtml(prop('text', 'label', 'children'))}</span>`,
	card,
	cardgrid: box('cards'),
	cardgroup: box('cards'),
	cards: box('cards'),
	codeblock: code,
	codegroup: box('tabs'),
	collapse: fold,
	collapsible: fold,
	columns: box('cards'),
	details: fold,
	expandable: fold,
	frame: box('group'),
	image,
	img: image,
	kbd: ({ body }) => `<kbd>${body}</kbd>`,
	link,
	linkcard: card,
	mermaid,
	step: ({ body }, prop) => {
		const title = escapeHtml(prop('title', 'label'));
		const head = title && element('p', { 'data-card-title': true }, title);

		return `${element('div', { 'data-step': true }, head + body)}\n`;
	},
	steps: box('steps'),
	tab,
	tabitem: tab,
	tabs: box('tabs'),
};

/** The attributes HTML and JSX name differently, of the ones a page keeps. */
const HTML_NAMES: Readonly<Record<string, string>> = {
	className: 'class',
	htmlFor: 'for',
};

/** The tags of HTML that have nothing inside. */
const EMPTY = new Set(['br', 'hr', 'img', 'input', 'wbr']);

/** How a tag is written, to show the one that cannot be drawn. */
const written = ({ name, props }: Component) => {
	const said = Object.entries(props).map(([key, value]) => {
		if (value === true) return key;

		return typeof value === 'string'
			? `${key}="${value}"`
			: `${key}={${value.code.length > 60 ? '…' : value.code}}`;
	});

	return `<${[name, ...said].join(' ')}>`;
};

/**
 * Draws an element of a page of MDX. The components pages use most have a look of
 * their own; of another one, which would have to be run, its name and what is inside
 * it are shown.
 *
 * @param component - the element
 *
 * @returns its HTML
 */
export const drawComponent = (component: Component): string => {
	const { body, isInline, name, props, scope } = component;
	const read = (value: JsxValue | undefined) => {
		if (value === undefined || value === true) return '';

		return typeof value === 'string'
			? value
			: (valueOf(value.code, scope) ?? '');
	};
	const prop = (...names: string[]) =>
		names
			.map((key) => (Object.hasOwn(props, key) ? read(props[key]) : ''))
			.find(Boolean) ?? '';

	// a fragment is only what it has inside
	if (!name) return body;

	// a tag of HTML, with its attributes written the JSX way
	if (/^[a-z]/u.test(name)) {
		const values = Object.fromEntries(
			Object.entries(props).map(([key, value]) => [
				Object.hasOwn(HTML_NAMES, key)
					? HTML_NAMES[key]
					: key.toLowerCase(),
				value === true ? true : read(value) || undefined,
			]),
		);

		return EMPTY.has(name)
			? `<${name}${attributes(values)}>`
			: element(name, values, body);
	}

	// `Tabs.Tab` is a tab
	const known = (name.split('.').at(-1) ?? name).toLowerCase();

	if (Object.hasOwn(KNOWN, known)) return KNOWN[known](component, prop);
	if (NOTES.has(known)) return note(component, prop);

	const tag = `<code>${escapeHtml(written(component))}</code>`;

	return isInline
		? `<span data-component="">${tag}${body}</span>`
		: `<div data-component="">${tag}${body}</div>\n`;
};
