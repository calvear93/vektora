import { type MermaidConfig } from 'mermaid';
import { copyPicture, standalone } from '../shell/picture.ts';

/** What a diagram says around it. */
export interface DiagramLabels {
	/** Said by a button of a diagram once it copied. */
	copied: string;
	/** The names of the buttons that copy it: as an image, as SVG, and its text. */
	copyDiagramImage: string;
	copyDiagramSource: string;
	copyDiagramSvg: string;
	/** Said over the code of a diagram that cannot be drawn, before the reason. */
	diagramError: string;
	/** The name of the button that shows it large. */
	enlarge: string;
	/** Said by a button of a diagram that could not copy. */
	notCopied: string;
}

/** How long a button says that it copied. */
const SAID_FOR = 1600;

/** The size of the letter of a diagram: the one of the text of the app. */
const FONT_SIZE = '14px';

/** How many drawings are kept: the ones of the page that is being written, and more. */
const KEPT = 60;

/** The drawings that were made, by their colours and their text. */
const drawn = new Map<string, string>();

let count = 0;

const hex = (value: number) => value.toString(16).padStart(2, '0');

/** Gives a colour of the app as `#rrggbb`, which is all Mermaid can count with. */
const colourReader = () => {
	const probe = document.createElement('span');
	const context = document
		.createElement('canvas')
		.getContext('2d', { willReadFrequently: true });

	probe.hidden = true;
	document.body.append(probe);

	return {
		end: () => probe.remove(),
		read: (name: string) => {
			probe.style.color = `var(${name})`;
			if (!context) return undefined;

			context.clearRect(0, 0, 1, 1);
			context.fillStyle = getComputedStyle(probe).color;
			context.fillRect(0, 0, 1, 1);

			const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;

			return `#${hex(red)}${hex(green)}${hex(blue)}`;
		},
	};
};

const readTheme = (): Pick<
	MermaidConfig,
	'darkMode' | 'theme' | 'themeVariables'
> => {
	const isDark = document.documentElement.dataset.theme === 'dark';
	const { end, read } = colourReader();
	const background = read('--ui-color-background');
	const text = read('--ui-color-foreground');
	const line = read('--ui-color-muted-foreground');
	const box = read('--ui-color-page');
	const border = read('--ui-color-primary');
	const second = read('--ui-color-card');

	end();

	// where nothing can be painted, Mermaid has colours of its own
	if (!background) return { theme: isDark ? 'dark' : 'default' };

	return {
		darkMode: isDark,
		theme: 'base',
		themeVariables: {
			background,
			clusterBkg: second,
			clusterBorder: line,
			edgeLabelBackground: background,
			lineColor: line,
			mainBkg: box,
			nodeBorder: border,
			noteBkgColor: second,
			noteBorderColor: line,
			noteTextColor: text,
			primaryBorderColor: border,
			primaryColor: box,
			primaryTextColor: text,
			secondaryColor: second,
			tertiaryColor: background,
			fontSize: FONT_SIZE,
			textColor: text,
			titleColor: text,
		},
	};
};

/** Whether a text asks for the layout of ELK, which is large and brought apart. */
const asksElk = (text: string) => /\belk\b/u.test(text);

/**
 * Draws a Mermaid text, in the colours of the app.
 *
 * @param text - the text
 *
 * @throws MermaidError with where the text is wrong
 * @returns the drawing, as a clean SVG
 */
export const drawText = async (text: string) => {
	const theme = readTheme();
	const key = `${JSON.stringify(theme)}\n${text}`;
	const known = drawn.get(key);

	if (known) return known;

	const id = `vektora-mermaid-${++count}`;

	try {
		const { default: mermaid } = await import('mermaid');

		if (asksElk(text))
			mermaid.registerLayoutLoaders(
				(await import('@mermaid-js/layout-elk')).default,
			);

		mermaid.initialize({
			...theme,
			fontFamily: 'inherit',
			securityLevel: 'strict',
			startOnLoad: false,
			suppressErrorRendering: true,
		});

		const { default: purify } = await import('dompurify');
		// Mermaid cleans what it draws at its strict level; once more here, so what
		// is put in the page does not rest on that alone
		const svg = purify.sanitize((await mermaid.render(id, text)).svg, {
			ADD_ATTR: ['dominant-baseline'],
			ADD_TAGS: ['foreignobject'],
			HTML_INTEGRATION_POINTS: { foreignobject: true },
		});

		drawn.set(key, svg);
		if (drawn.size > KEPT) drawn.delete(drawn.keys().next().value ?? '');

		return svg;
	} finally {
		// what Mermaid leaves behind when it fails is not part of the page
		document.querySelector(`body > #${id}, body > #d${id}`)?.remove();
	}
};

/**
 * Draws a Mermaid block in its place, in the colours of the app. Mermaid is brought
 * only when a page has one; a diagram that cannot be drawn stays as its code, with
 * what is wrong.
 *
 * @param block - the `code` element
 * @param options - what is said around it, and what is done with it
 */
export const drawDiagram = async (
	block: HTMLElement,
	{
		className,
		isCurrent,
		labels,
		lookClassName,
		onEnlarge,
	}: {
		className: string;
		/** What dresses the drawing as the app is. */
		lookClassName: string;
		/** Whether the page is still the one the block is of. */
		isCurrent: () => boolean;
		labels: DiagramLabels;
		onEnlarge: (svg: string) => void;
	},
) => {
	const place = block.closest('pre') ?? block;

	try {
		const svg = await drawText(block.textContent);

		if (!isCurrent()) return;

		const source = block.textContent;
		const figure = document.createElement('figure');
		const drawing = document.createElement('div');
		const tools = document.createElement('div');
		const enlarge = () => onEnlarge(svg);
		const tool = (name: string, run: () => Promise<void> | void) => {
			const button = document.createElement('button');

			button.type = 'button';
			button.textContent = name;
			button.addEventListener('click', () => {
				void (async () => {
					const said = await Promise.resolve()
						.then(run)
						.then(
							() => labels.copied,
							() => labels.notCopied,
						);

					// what only shows something has nothing to say after
					if (run === enlarge) return;

					button.textContent = said;
					setTimeout(() => {
						button.textContent = name;
					}, SAID_FOR);
				})();
			});
			tools.append(button);
		};
		const picture = () => {
			const image = drawing.querySelector('svg');

			if (!image) throw new Error('no drawing');

			return standalone(image);
		};

		figure.className = className;
		if (place.dataset.line) figure.dataset.line = place.dataset.line;
		drawing.className = lookClassName;
		// cleaned where it was drawn
		drawing.innerHTML = svg;
		tools.dataset.diagramTools = '';
		tool(labels.enlarge, enlarge);
		tool(labels.copyDiagramSource, () =>
			navigator.clipboard.writeText(source),
		);
		tool(labels.copyDiagramSvg, () =>
			navigator.clipboard.writeText(picture().text),
		);
		tool(labels.copyDiagramImage, () => {
			const { size, text } = picture();

			return copyPicture(text, size);
		});
		figure.append(drawing, tools);
		place.replaceWith(figure);
	} catch (error) {
		if (!isCurrent()) return;

		const said = document.createElement('p');

		said.dataset.problem = '';
		said.textContent = `${labels.diagramError}: ${
			(error instanceof Error ? error.message : String(error)).split(
				'\n',
				1,
			)[0]
		}`;
		place.before(said);
	}
};
