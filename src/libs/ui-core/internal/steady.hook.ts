import { useEffect, useRef, useState } from 'react';

/**
 * Keeps something on show for a moment at least: what is over in a blink would only be
 * a flicker.
 *
 * @param isOn - whether it is on
 * @param least - for how long it stays, in milliseconds
 *
 * @returns whether it is on show
 */
export const useSteady = (isOn: boolean, least = 400) => {
	const [isShown, setShown] = useState(isOn);
	const since = useRef(0);

	if (isOn && !isShown) setShown(true);

	useEffect(() => {
		if (isOn) {
			since.current = performance.now();

			return undefined;
		}

		if (!isShown) return undefined;

		const timer = setTimeout(
			() => setShown(false),
			Math.max(0, least - (performance.now() - since.current)),
		);

		return () => clearTimeout(timer);
	}, [isOn, isShown, least]);

	return isShown;
};
