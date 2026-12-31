import createPurify from 'dompurify';
import {
	useDeferredValue,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from 'react';
import { followScroll } from '../scroll.event.ts';
import { useThemeCount } from '../theme-count.hook.ts';
import { DiagramDialog, type DiagramDialogProps } from './DiagramDialog.tsx';
import { headingId, imageKind, resolveLink } from './markdown.model.ts';
import { parseMarkdown, toggleTask } from './markdown.parse.ts';
import { type CodeLabels, colourCode, frameCode } from './page.code.ts';
import { type DiagramLabels, drawDiagram } from './page.diagram.ts';
import { copyQuotes } from './page.quote.ts';
import {
	drawEmoji,
	drawMaths,
	dressPage,
	lineAtTop,
	makeTabs,
	type PageLabels,
	scrollToLine,
} from './page.dress.ts';
import syntax from '../syntax.module.css';
import look from './diagram-look.module.css';
import styles from './MarkdownPreview.module.css';

export interface MarkdownPreviewProps {
	/** The folder of the file, absolute: links and pictures are found from it. */
	basePath: string;
	/** The Markdown of the page. */
	text: string;
	labels: CodeLabels &
		DiagramDialogProps['labels'] &
		DiagramLabels &
		PageLabels & {
			/** Said in place of a picture that could not be shown. */
			brokenImage: string;
			/** The name of the page, for who cannot see it. */
			preview: string;
		};
	/** Whether it is a page of MDX: its components are drawn, and never run. */
	isMdx?: boolean;
	/** Whether it is a piece of a page: as tall as what it says, with no margins. */
	isPiece?: boolean;
	/** The path of the file: the editor beside the page moves with it. */
	path?: string;
	/** Gives a picture of this machine, as a data URL. */
	loadImage: (path: string) => Promise<string>;
	/** Called with a link to the web the person followed. */
	onOpenExternal: (url: string) => void;
	/** Called with the file a link the person followed leads to. */
	onOpenFile: (path: string) => void;
	/** Called with the text once a task of the page is marked; without it they are only seen. */
	onChange?: (text: string) => void;
}

/** Where the source of a picture waits until the page decides what to do with it. */
const SOURCE = 'data-source';

const purify = createPurify(globalThis.window);

// a picture starts loading the moment it has a source, attached or not: its source is
// taken away while the page is cleaned, and given back only to the ones of this machine
purify.addHook('afterSanitizeAttributes', (node) => {
	// nothing else of the page fetches anything: only a link keeps where it leads
	if (node.nodeName !== 'IMG') {
		for (const name of ['src', 'poster', 'background', 'xlink:href'])
			node.removeAttribute(name);
		if (node.nodeName !== 'A') node.removeAttribute('href');
		// the box of a task is the only field a page has
		if (
			node.nodeName === 'INPUT' &&
			node.getAttribute('type') !== 'checkbox'
		)
			node.remove();

		return;
	}

	const source = node.getAttribute('src');

	node.removeAttribute('src');
	node.removeAttribute('srcset');
	if (source) node.setAttribute(SOURCE, source);
});

/**
 * The page a Markdown text makes, with nothing in it that could run or style the app.
 *
 * @param text - the Markdown
 * @param isMdx - whether it is a page of MDX
 *
 * @returns its HTML, clean
 */
export const renderMarkdown = (text: string, isMdx = false) =>
	purify.sanitize(parseMarkdown(text, isMdx), {
		ADD_ATTR: [SOURCE],
		FORBID_ATTR: [
			'style',
			'srcset',
			'action',
			'formaction',
			'poster',
			'background',
			'usemap',
			'ping',
		],
		FORBID_TAGS: [
			'style',
			'script',
			'iframe',
			'frame',
			'object',
			'embed',
			'form',
			'button',
			'textarea',
			'select',
			'link',
			'meta',
			'base',
			// what loads a file of its own, or leads somewhere a link does not
			'video',
			'audio',
			'source',
			'track',
			'picture',
			'svg',
			'math',
			'image',
			'map',
			'area',
		],
	});

/**
 * A Markdown text as a page: what GitHub writes, and maths, diagrams, notes, footnotes,
 * tabs and the components of MDX. Its links are followed by the app, not by the web view, and it asks
 * for nothing from another machine.
 *
 * @param props - markdown preview props
 *
 * @returns markdown preview
 */
export const MarkdownPreview = ({
	basePath,
	isMdx = false,
	isPiece = false,
	labels,
	loadImage,
	onChange,
	onOpenExternal,
	onOpenFile,
	path,
	text,
}: MarkdownPreviewProps) => {
	const page = useRef<HTMLElement>(null);
	const latest = useRef({ labels, loadImage, onOpenExternal, onOpenFile });
	const scroller = useRef<HTMLDivElement>(null);
	const contents = useRef<HTMLElement>(null);
	/** The pictures that were read: they do not blink while the text is written. */
	const pictures = useRef(new Map<string, string>());
	const [enlarged, setEnlarged] = useState<string>();
	const themeCount = useThemeCount();
	// the page follows the text a moment behind: a long one is not made again at
	// every key, and the editor beside it never waits for it
	const shown = useDeferredValue(text);
	const html = useMemo(() => renderMarkdown(shown, isMdx), [shown, isMdx]);
	const canMark = onChange !== undefined;

	useEffect(() => {
		latest.current = { labels, loadImage, onOpenExternal, onOpenFile };
	});

	// what the clean page still needs: names for its headings, its pictures, and the
	// colours of its code
	useEffect(() => {
		const root = page.current;
		let isCurrent = true;

		if (!root) return;

		// cleaned by renderMarkdown, and with no picture that has a source yet
		root.innerHTML = html;

		const said = latest.current.labels;
		const index = dressPage(root, said);

		contents.current?.replaceChildren(...(index ? [index] : []));
		contents.current?.toggleAttribute('hidden', !index);

		for (const box of root.querySelectorAll<HTMLInputElement>(
			'input[type="checkbox"]',
		))
			box.disabled = !canMark;

		for (const image of root.querySelectorAll<HTMLImageElement>(
			`img[${SOURCE}]`,
		)) {
			const source = image.getAttribute(SOURCE) ?? '';
			const kind = imageKind(source);
			const target = resolveLink(basePath, source);
			const replace = (said: string) => {
				const note = document.createElement('span');

				note.className = styles.missing;
				note.textContent = said;
				image.replaceWith(note);
			};

			image.removeAttribute(SOURCE);

			if (kind === 'inline') image.src = source;
			// a picture from somewhere else is not asked for: its text stands for it
			else if (kind === 'remote' || target.kind !== 'file')
				replace(image.alt || source);
			else if (pictures.current.has(target.path))
				image.src = pictures.current.get(target.path)!;
			else
				void (async () => {
					try {
						const data = await latest.current.loadImage(
							target.path,
						);

						pictures.current.set(target.path, data);
						if (isCurrent) image.src = data;
					} catch {
						if (isCurrent)
							replace(
								`${latest.current.labels.brokenImage}: ${image.alt || source}`,
							);
					}
				})();
		}

		for (const block of root.querySelectorAll<HTMLElement>('pre > code')) {
			const name =
				/(?:^|\s)language-(?<name>\S+)/u.exec(block.className)?.groups
					?.name ?? '';

			if (name === 'mermaid') {
				void drawDiagram(block, {
					className: styles.diagram,
					labels: said,
					lookClassName: look.look,
					onEnlarge: setEnlarged,
					isCurrent: () => isCurrent,
				});
				continue;
			}

			// a set of tabs says what each block is
			frameCode(block, name, said);
			void colourCode(block, name, () => isCurrent);
		}

		makeTabs(root);
		copyQuotes(root, said);
		void drawMaths(root, () => isCurrent).catch(() => undefined);
		void drawEmoji(root, () => isCurrent).catch(() => undefined);

		return () => {
			isCurrent = false;
		};
	}, [html, basePath, canMark, themeCount]);

	// the index beside the page says where in it one is
	useEffect(() => {
		const element = scroller.current;

		if (!element || isPiece) return;

		const tell = () => {
			const links = [...(contents.current?.querySelectorAll('a') ?? [])];

			if (links.length === 0) return;

			const { top } = element.getBoundingClientRect();
			const headings = [
				...(page.current?.querySelectorAll('h1, h2, h3, h4, h5, h6') ??
					[]),
			];
			const at = headings.findLastIndex(
				(heading) => heading.getBoundingClientRect().top <= top + 96,
			);

			for (const [index, link] of links.entries())
				if (index === Math.max(at, 0)) link.ariaCurrent = 'location';
				else link.removeAttribute('aria-current');
		};

		tell();
		element.addEventListener('scroll', tell, { passive: true });

		return () => element.removeEventListener('scroll', tell);
	}, [html, isPiece]);

	const mark = useEffectEvent((box: HTMLInputElement) => {
		const boxes = [
			...(page.current?.querySelectorAll('input[type="checkbox"]') ?? []),
		];
		const next = toggleTask(text, boxes.indexOf(box), boxes.length);

		if (next === undefined) box.checked = !box.checked;
		else onChange?.(next);
	});

	useEffect(() => {
		const root = page.current;
		const onMark = ({ target }: Event) => {
			if (target instanceof HTMLInputElement) mark(target);
		};

		root?.addEventListener('change', onMark);

		return () => root?.removeEventListener('change', onMark);
	}, []);

	// the page and the editor beside it move together
	useEffect(() => {
		const root = page.current;
		const element = scroller.current;

		if (!root || !element || !path) return;

		return followScroll(
			{ from: 'page', path, scroller: element },
			() => lineAtTop(root, element),
			(line) => scrollToLine(root, element, line),
		);
	}, [path]);

	// the web view goes nowhere: where a link leads is the app's to decide. Enter on
	// a link is a click too
	useEffect(() => {
		const root = page.current;
		const element = scroller.current;

		if (!root || !element) return;

		const follow = (event: MouseEvent) => {
			// whatever leads somewhere is followed here, never by the web view
			const link = (event.target as Element).closest('a, area');

			if (!link) return;

			event.preventDefault();

			const target = resolveLink(
				basePath,
				link.getAttribute('href') ?? '',
			);

			if (target.kind === 'external')
				latest.current.onOpenExternal(target.url);
			if (target.kind === 'file') latest.current.onOpenFile(target.path);
			if (target.kind === 'anchor')
				[...root.querySelectorAll('[id]')]
					.find(
						({ id }) =>
							id === target.id || id === headingId(target.id),
					)
					?.scrollIntoView({ block: 'start' });
		};

		element.addEventListener('click', follow);
		element.addEventListener('auxclick', follow);

		return () => {
			element.removeEventListener('click', follow);
			element.removeEventListener('auxclick', follow);
		};
	}, [basePath]);

	return (
		<div
			className={styles.scroller}
			data-piece={isPiece || undefined}
			ref={scroller}
		>
			<nav
				aria-label={labels.contents}
				className={styles.contents}
				hidden
				ref={contents}
			/>
			<article
				aria-label={labels.preview}
				className={`${styles.page} ${syntax.syntax}`}
				ref={page}
			/>
			{enlarged !== undefined && (
				<DiagramDialog
					labels={labels}
					onClose={() => setEnlarged(undefined)}
					svg={enlarged}
				/>
			)}
		</div>
	);
};
