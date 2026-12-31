import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { followLook } from './editor-look.ts';
import { SYNTAX_PARTS } from '../syntax.parts.ts';

/** The fonts code falls back to when none was chosen. */
const MONOSPACE = "ui-monospace, 'Cascadia Mono', consolas, menlo, monospace";

/** A cursor drawn as a block. */
const BLOCK_CURSOR = {
	backgroundColor:
		'color-mix(in srgb, var(--ui-color-foreground) 45%, transparent)',
	borderInlineStart: 'none',
	inlineSize: '1ch',
	marginInlineStart: '0',
};

/** A cursor drawn as an underline. */
const UNDERLINE_CURSOR = {
	borderInlineStart: 'none',
	boxShadow: 'inset 0 -2px var(--ui-color-foreground)',
	inlineSize: '1ch',
	marginInlineStart: '0',
};

/**
 * How the editor looks. Every colour is a variable of the kit, so the editor follows
 * the theme without being told that it changed.
 */
const look = EditorView.theme({
	'&.cm-focused': { outline: 'none' },
	'.cm-content': {
		caretColor: 'var(--ui-color-foreground)',
		paddingBlock: 'var(--code-padding-top, 12px) 30vh',
	},
	'&': {
		backgroundColor: 'var(--ui-color-background)',
		blockSize: '100%',
		color: 'var(--ui-color-foreground)',
		// the zoom of the content is set on the workspace around it
		fontSize: 'calc(var(--code-size, 13.5px) * var(--content-zoom, 1))',
	},
	// the line of the cursor is of who writes: a text that is read has none
	'.cm-activeLine': { backgroundColor: 'transparent' },
	'&.cm-focused .cm-activeLine': {
		backgroundColor:
			'var(--code-active-line, color-mix(in srgb, var(--ui-color-foreground) 3.5%, transparent))',
	},
	'.cm-activeLineGutter': {
		backgroundColor: 'transparent',
		color: 'inherit',
	},
	'&.cm-focused .cm-activeLineGutter': {
		color: 'var(--ui-color-foreground)',
	},
	'.cm-button': {
		backgroundColor: 'var(--ui-color-card)',
		backgroundImage: 'none',
		border: '1px solid var(--ui-color-line)',
		borderRadius: 'var(--ui-radius-base)',
		color: 'inherit',
	},
	'.cm-cursor, .cm-dropCursor': {
		borderInlineStartColor: 'var(--ui-color-foreground)',
		borderInlineStartWidth: 'var(--code-cursor-width, 1.2px)',
	},
	// how it comes and goes: the editor starts its animation again as it is typed in
	'&.cm-focused > .cm-scroller > .cm-cursorLayer': {
		animationIterationCount: 'var(--code-blink-count, infinite)',
		animationTimingFunction: 'var(--code-blink, steps(1))',
	},
	':root[data-code-cursor="block"] &:not([data-code-look] *) .cm-cursor':
		BLOCK_CURSOR,
	'[data-code-look][data-code-cursor="block"] & .cm-cursor': BLOCK_CURSOR,
	':root[data-code-cursor="underline"] &:not([data-code-look] *) .cm-cursor':
		UNDERLINE_CURSOR,
	'[data-code-look][data-code-cursor="underline"] & .cm-cursor': UNDERLINE_CURSOR,
	'.cm-foldPlaceholder': {
		backgroundColor: 'var(--ui-color-hover)',
		border: 'none',
		borderRadius: 'var(--ui-radius-base)',
		color: 'var(--ui-color-muted-foreground)',
		marginInline: '4px',
		paddingInline: '6px',
	},
	// how to fold is wanted where the pointer is; what is folded always says so
	'.cm-foldGutter .cm-gutterElement': { cursor: 'pointer' },
	'.cm-foldGutter span[title]': {
		opacity: '0',
		transition: 'opacity 0.12s',
	},
	'.cm-gutters:hover .cm-foldGutter span[title], .cm-foldGutter span[data-folded]':
		{ opacity: '1' },
	'.cm-gutters': {
		backgroundColor: 'var(--ui-color-background)',
		border: 'none',
		color: 'color-mix(in srgb, var(--ui-color-muted-foreground) 72%, transparent)',
		fontVariantNumeric: 'tabular-nums',
	},
	'.cm-line': { paddingInline: '8px 24px' },
	'.cm-lineNumbers .cm-gutterElement': {
		minInlineSize: '44px',
		paddingInline: '12px 4px',
	},
	'.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
		outline: 'none',
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-primary) 22%, transparent)',
	},
	'.cm-panels': {
		backgroundColor: 'var(--ui-color-page)',
		color: 'var(--ui-color-foreground)',
	},
	'.cm-panels.cm-panels-top': {
		borderBlockEnd: '1px solid var(--ui-color-line-soft)',
	},
	'.cm-scroller': {
		fontFamily: `var(--viewer-font, ${MONOSPACE})`,
		fontVariantLigatures: 'var(--code-ligatures, normal)',
		fontWeight: 'var(--code-weight, 400)',
		letterSpacing: 'var(--code-spacing, 0)',
		lineHeight: 'var(--code-line-height, 1.6)',
	},
	'.cm-searchMatch': {
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-warning-base) 40%, transparent)',
	},
	'.cm-searchMatch.cm-searchMatch-selected': {
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-warning-base) 75%, transparent)',
	},
	'.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
		{
			backgroundColor:
				'color-mix(in srgb, var(--ui-color-primary) 26%, transparent)',
		},
	'.cm-selectionMatch': {
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-primary) 14%, transparent)',
	},
	'.cm-textfield': {
		backgroundColor: 'var(--ui-color-background)',
		border: '1px solid var(--ui-color-line)',
		borderRadius: 'var(--ui-radius-base)',
		color: 'inherit',
	},
});

/** What each part of code is coloured with (the variables of syntax.module.css). */
const colours = HighlightStyle.define([
	...SYNTAX_PARTS.map(([part, tag]) => ({
		color: `var(--syntax-${part})`,
		tag,
		...(part === 'comment' && { fontStyle: 'italic' }),
	})),
	{ fontWeight: '600', tag: [tags.heading, tags.strong] },
	{ fontStyle: 'italic', tag: tags.emphasis },
	{ tag: tags.strikethrough, textDecoration: 'line-through' },
]);

/** The look of the editor and the colours of its code. */
export const codeTheme: Extension = [
	look,
	syntaxHighlighting(colours),
	followLook,
];
