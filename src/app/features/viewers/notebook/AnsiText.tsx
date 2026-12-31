import { type CSSProperties } from 'react';
import { type AnsiStyle, readAnsi } from './ansi.model.ts';

/** One of the sixteen colours is of the theme: the page has them as variables. */
const colorOf = (color: number | string | undefined) =>
	typeof color === 'number' ? `var(--ansi-${color})` : color;

const styleOf = (style: AnsiStyle): CSSProperties => {
	const color = colorOf(style.color);
	const background = colorOf(style.background);

	return {
		fontStyle: style.isItalic ? 'italic' : undefined,
		fontWeight: style.isBold ? 600 : undefined,
		opacity: style.isDim ? 0.7 : undefined,
		textDecoration: style.isUnderlined ? 'underline' : undefined,
		backgroundColor: style.isInverse
			? (color ?? 'var(--ui-color-foreground)')
			: background,
		color: style.isInverse
			? (background ?? 'var(--ui-color-background)')
			: color,
	};
};

/**
 * What a program wrote for a terminal, in the colours it asked for.
 *
 * @param props - ansi text props
 * @param props.text - what it wrote
 *
 * @returns ansi text
 */
export const AnsiText = ({ text }: { text: string }) =>
	readAnsi(text).map(({ style, text: piece }, index) =>
		Object.keys(style).length === 0 ? (
			piece
		) : (
			<span key={index} style={styleOf(style)}>
				{piece}
			</span>
		),
	);
