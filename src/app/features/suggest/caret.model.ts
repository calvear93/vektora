/** What makes a letter be in the same place in a copy of a field. */
const COPIED = [
	'borderBlockWidth',
	'borderInlineWidth',
	'boxSizing',
	'fontFamily',
	'fontFeatureSettings',
	'fontSize',
	'fontStyle',
	'fontWeight',
	'inlineSize',
	'letterSpacing',
	'lineHeight',
	'overflowWrap',
	'paddingBlock',
	'paddingInline',
	'tabSize',
	'textIndent',
	'wordBreak',
	'wordSpacing',
] as const;

/**
 * Where a letter of a field is in the window: a field does not say it, so its text is
 * drawn apart, just as it is, and measured there.
 *
 * @param field - the field
 * @param at - which letter
 *
 * @returns where it is, and how tall its line is
 */
export const letterPlace = (
	field: HTMLInputElement | HTMLTextAreaElement,
	at: number,
) => {
	const copy = document.createElement('div');
	const mark = document.createElement('span');
	const own = getComputedStyle(field);

	for (const name of COPIED) copy.style[name] = own[name];
	Object.assign(copy.style, {
		insetBlockStart: '0',
		insetInlineStart: '0',
		position: 'fixed',
		visibility: 'hidden',
		whiteSpace: field instanceof HTMLInputElement ? 'pre' : 'pre-wrap',
	});
	copy.textContent = field.value.slice(0, at);
	mark.textContent = field.value.slice(at) || '.';
	copy.append(mark);
	document.body.append(copy);

	const box = field.getBoundingClientRect();
	const whole = copy.getBoundingClientRect();
	const letter = mark.getClientRects()[0] ?? whole;

	copy.remove();

	const top = box.top + letter.top - whole.top - field.scrollTop;

	return {
		height: letter.height,
		left: box.left + letter.left - whole.left - field.scrollLeft,
		// a line that is scrolled out of sight is told by the edge it went past
		top: Math.min(Math.max(top, box.top), box.bottom - letter.height),
	};
};
