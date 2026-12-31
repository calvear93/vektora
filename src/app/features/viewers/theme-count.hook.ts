import { useEffect, useState } from 'react';
import { THEME_ATTRIBUTES } from '../terminal/terminal.theme.ts';

/**
 * How many times the colours of the app changed: what is drawn with them, and not by
 * the styles, is drawn again.
 *
 * @returns a count
 */
export const useThemeCount = () => {
	const [count, setCount] = useState(0);

	useEffect(() => {
		const observer = new MutationObserver(() =>
			setCount((times) => times + 1),
		);

		observer.observe(document.documentElement, {
			attributeFilter: [...THEME_ATTRIBUTES],
		});

		return () => observer.disconnect();
	}, []);

	return count;
};
