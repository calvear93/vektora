import { appKeys } from '../../shortcuts/app-keys.extension.ts';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { search, searchKeymap } from '@codemirror/search';
import {
	Annotation,
	Compartment,
	EditorState,
	type Extension,
} from '@codemirror/state';
import {
	drawSelection,
	EditorView,
	highlightSpecialChars,
	keymap,
	lineNumbers,
} from '@codemirror/view';
import { getDefaultStore } from 'jotai';
import { configAtom } from '../../../store/config.store.ts';
import { changesBetween } from '../../diff-engine/changes.model.ts';
import { codeTheme } from '../code/code.theme.ts';
import { languageOf, loadLanguage } from '../language.model.ts';
import { dressable } from './diff-dress.extension.ts';

/** Marks a change that came from outside: it is not the person's. */
export const fromOutside = Annotation.define<boolean>();

/** Tells the styles how much of the lines is in sight, for what stays there with them. */
const tellSight = EditorView.updateListener.of(({ geometryChanged, view }) => {
	if (!geometryChanged) return;

	view.requestMeasure({
		key: 'vektora-sight',
		read: ({ dom, scrollDOM }) => {
			const gutters =
				dom.querySelector<HTMLElement>('.cm-gutters')?.offsetWidth ?? 0;

			return { gutters, sight: scrollDOM.clientWidth - gutters };
		},
		write: ({ gutters, sight }, { dom }) => {
			dom.style.setProperty('--sight-start', `${gutters}px`);
			dom.style.setProperty('--sight', `${sight}px`);
		},
	});
});

/** Lines are not wrapped: all are as tall, and what is across stays across. */
const base: Extension = [
	lineNumbers(),
	drawSelection(),
	// what a text hides is seen by who reviews it: controls, and marks that turn it round
	highlightSpecialChars(),
	search({ top: true }),
	codeTheme,
	dressable,
	tellSight,
];

export interface CompareEditorOptions {
	/** The name of the editor, for who cannot see it. */
	label: string;
	parent: Element;
	path: string;
	text: string;
	extensions?: Extension;
	/** Whether it can be typed in. */
	isEditable?: boolean;
	/** Called once its grammar arrived. */
	onColoured?: () => void;
}

/** An editor whose lines stand beside those of another. */
export interface CompareEditor {
	view: EditorView;
	destroy: () => void;
	setEditable: (isEditable: boolean) => void;
	/** Puts another text in it, touching only what differs. */
	setText: (text: string) => void;
}

const editing = (isEditable: boolean): Extension => [
	EditorState.readOnly.of(!isEditable),
	// what cannot be typed in can still be gone through with the keys
	EditorView.contentAttributes.of({
		'aria-readonly': String(!isEditable),
	}),
];

/**
 * An editor to compare a text with another: with no wrapping, coloured when its grammar
 * arrives, and ready to be dressed.
 *
 * @param options - editor options
 *
 * @returns the editor
 */
export const createCompareEditor = ({
	extensions = [],
	isEditable = false,
	label,
	onColoured,
	parent,
	path,
	text,
}: CompareEditorOptions): CompareEditor => {
	const grammar = new Compartment();
	const mode = new Compartment();
	const language = languageOf(path);
	let isGone = false;
	const view = new EditorView({
		parent,
		state: EditorState.create({
			doc: text,
			extensions: [
				extensions,
				base,
				// as wide as in the viewer of code
				EditorState.tabSize.of(
					getDefaultStore().get(configAtom)?.editor?.tabSize ?? 4,
				),
				history(),
				appKeys(),
				keymap.of([
					...defaultKeymap,
					...historyKeymap,
					...searchKeymap,
				]),
				EditorView.contentAttributes.of({ 'aria-label': label }),
				mode.of(editing(isEditable)),
				grammar.of([]),
			],
		}),
	});

	if (language)
		void loadLanguage(language).then(
			(support) => {
				if (isGone) return;

				view.dispatch({ effects: grammar.reconfigure(support) });
				onColoured?.();
			},
			() => undefined,
		);

	return {
		view,
		destroy: () => {
			isGone = true;
			view.destroy();
		},
		setEditable: (isNow) =>
			view.dispatch({ effects: mode.reconfigure(editing(isNow)) }),
		setText: (next) => {
			const held = view.state.doc.toString();
			const wanted = next.replaceAll(/\r\n?/gu, '\n');

			if (held !== wanted)
				view.dispatch({
					annotations: fromOutside.of(true),
					changes: changesBetween(held, wanted),
				});
		},
	};
};

/**
 * Has several editors scroll as one: they are all as tall, so that the place of one is
 * the place of the others.
 *
 * @param views - the editors
 * @param onScroll - called with how far down they are
 *
 * @returns what stops it
 */
export const scrollTogether = (
	views: readonly EditorView[],
	onScroll: (top: number) => void,
) => {
	const stops = views.map((view) => {
		const { scrollDOM } = view;
		const follow = () => {
			const { scrollLeft, scrollTop } = scrollDOM;

			for (const { scrollDOM: other } of views) {
				if (other === scrollDOM) continue;
				if (Math.abs(other.scrollTop - scrollTop) >= 1)
					other.scrollTop = scrollTop;
				if (Math.abs(other.scrollLeft - scrollLeft) >= 1)
					other.scrollLeft = Math.min(
						scrollLeft,
						other.scrollWidth - other.clientWidth,
					);
			}
			onScroll(scrollTop);
		};

		scrollDOM.addEventListener('scroll', follow, { passive: true });

		return () => scrollDOM.removeEventListener('scroll', follow);
	});

	return () => {
		for (const stop of stops) stop();
	};
};
