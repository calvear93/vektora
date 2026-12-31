import createPurify from 'dompurify';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useThemeCount } from '../theme-count.hook.ts';
import styles from './NotebookPage.module.css';

const purify = createPurify(globalThis.window);

/** Nothing of it is fetched from another machine, and its links open no window. */
const GUARD =
	'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:"><base target="_blank">';

/** The tokens of the app a page of an output is drawn with. */
const TOKENS = [
	'--ui-color-foreground',
	'--ui-color-muted-foreground',
	'--ui-color-primary',
	'--ui-font-body',
] as const;

/** How a table looks when the output says nothing of it. */
const LOOK = `
html { color-scheme: var(--scheme); }
body { margin: 0; color: var(--ui-color-foreground); font: 13px/1.5 var(--ui-font-body, sans-serif); overflow-wrap: break-word; }
a { color: var(--ui-color-primary); }
table { border-collapse: collapse; border: 0; font-variant-numeric: tabular-nums; }
th, td { padding: 5px 16px 5px 6px; border: 0; border-bottom: 1px solid color-mix(in srgb, var(--ui-color-foreground) 9%, transparent); text-align: right; }
th { color: var(--ui-color-muted-foreground); font-weight: 600; font-size: 12px; }
tbody tr:last-child > * { border-bottom: 0; }
tbody tr:hover > * { background: color-mix(in srgb, var(--ui-color-foreground) 3%, transparent); }
img { max-width: 100%; }
`;

export interface HtmlOutputProps {
	html: string;
	/** The name of the page, for who cannot see it. */
	label: string;
	/** Called with a link to the web the person followed. */
	onOpenExternal: (url: string) => void;
}

/**
 * The page a cell gave, as a table of data. It is kept apart from the app: its styles
 * are its own, its programs were taken away and could not run, and it reaches no
 * network. It is as tall as what it says.
 *
 * @param props - html output props
 *
 * @returns html output
 */
export const HtmlOutput = ({
	html,
	label,
	onOpenExternal,
}: HtmlOutputProps) => {
	const frame = useRef<HTMLIFrameElement>(null);
	const [height, setHeight] = useState(0);
	const [loads, setLoads] = useState(0);
	const themeCount = useThemeCount();

	/** Gives the page the colours of the app: a frame does not take them by itself. */
	const paint = () => {
		const page = frame.current?.contentDocument?.documentElement;
		const own = getComputedStyle(document.documentElement);

		if (!page) return;

		for (const token of TOKENS)
			page.style.setProperty(token, own.getPropertyValue(token));
		page.style.setProperty(
			'--scheme',
			document.documentElement.dataset.theme === 'light'
				? 'light'
				: 'dark',
		);
	};

	useEffect(paint, [loads, themeCount]);

	const open = useEffectEvent((event: MouseEvent) => {
		// the page is of another window: its elements are not of the classes of this one
		const link = (event.target as Element).closest?.('a');

		event.preventDefault();

		const url = link?.getAttribute('href') ?? '';

		if (/^https?:/iu.test(url)) onOpenExternal(url);
	});

	useEffect(() => {
		const body = frame.current?.contentDocument?.body;

		if (!body || typeof ResizeObserver === 'undefined') return;

		const observer = new ResizeObserver(() =>
			setHeight(body.ownerDocument.documentElement.offsetHeight),
		);

		observer.observe(body);
		body.addEventListener('click', open);
		body.addEventListener('auxclick', open);

		return () => {
			observer.disconnect();
			body.removeEventListener('click', open);
			body.removeEventListener('auxclick', open);
		};
	}, [loads]);

	const page = purify.sanitize(html, {
		ADD_TAGS: ['style'],
		FORBID_ATTR: ['srcset', 'action', 'formaction', 'ping'],
		// a style that comes first would be dropped with the head
		FORCE_BODY: true,
		FORBID_TAGS: [
			'form',
			'iframe',
			'object',
			'embed',
			'link',
			'meta',
			'base',
		],
	});

	return (
		<iframe
			className={styles.frame}
			data-html-output
			onLoad={() => setLoads((times) => times + 1)}
			ref={frame}
			referrerPolicy='no-referrer'
			// the app reads how tall it is; nothing in it can run
			sandbox='allow-same-origin'
			srcDoc={`${GUARD}<style>${LOOK}</style>${page}`}
			style={{ blockSize: height }}
			title={label}
		/>
	);
};
