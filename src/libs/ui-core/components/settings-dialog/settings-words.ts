import { Children, isValidElement, type ReactNode } from 'react';
import { type UiTexts } from '../../i18n/en.ts';

interface Choice {
	label: ReactNode;
	value: unknown;
}

const isChoice = (value: unknown): value is Choice =>
	typeof value === 'object' &&
	value !== null &&
	'label' in value &&
	'value' in value;

/** The choices a control offers: its `options`, or those of a control inside of it. */
const choicesOf = (children: ReactNode): Choice[] =>
	Children.toArray(children).flatMap((child) => {
		if (!isValidElement<{ children?: ReactNode; options?: unknown }>(child))
			return [];

		const { children: inner, options } = child.props;

		return Array.isArray(options)
			? options.filter(isChoice)
			: typeof inner === 'function'
				? []
				: choicesOf(inner);
	});

/**
 * What the options of the settings call each of their values: `dark` is «Dark» in its
 * control. The rows teach it as they are drawn, so a change is told as it was chosen.
 *
 * @returns what learns them and what tells them
 */
export const createWords = () => {
	const known = new Map<string, Map<string, string>>();

	return {
		/** Learns the names of the choices of an option, from its control. */
		learn: (option: string, control: ReactNode) => {
			const choices = choicesOf(control);

			if (choices.length === 0) return;

			const names = known.get(option) ?? new Map<string, string>();

			for (const { label, value } of choices)
				if (typeof label === 'string') names.set(String(value), label);

			known.set(option, names);
		},
		/** A value in words: as its control calls it, or as it is. */
		say: (
			option: string,
			value: unknown,
			texts: UiTexts['settings'],
		): string => {
			const own = known.get(option)?.get(String(value ?? ''));

			if (own) return own;
			if (value === true) return texts.on;
			if (value === false) return texts.off;
			if (value === undefined || value === null || value === '')
				return texts.unset;
			if (Array.isArray(value)) return texts.items(value.length);

			return typeof value === 'object'
				? JSON.stringify(value)
				: String(value as number | string);
		},
	};
};

export type SettingsWords = ReturnType<typeof createWords>;
