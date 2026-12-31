import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useEffectEvent } from 'react';
import { configOf } from '../../store/config.store.ts';
import {
	currentUsageAtom,
	refreshUsageAtom,
	usageTriedAtom,
} from './usage.store.ts';

/** How often it is looked at whether it is time, in milliseconds. */
const LOOKS_EVERY = 30_000;

/**
 * Asks Claude for the usage as often as the settings say, while the window is in sight:
 * what the agents tell only changes with their answers, and other sessions of the person,
 * out of the app, use the same limits. No model is asked.
 */
export const useUsageRefresh = () => {
	const every = useAtomValue(configOf('agents'))?.agents.usageMinutes ?? 0;
	const { at } = useAtomValue(currentUsageAtom);
	const triedAt = useAtomValue(usageTriedAtom);
	const refresh = useSetAtom(refreshUsageAtom);
	const look = useEffectEvent(() => {
		// since it was last known, or last tried: a time that failed waits the same
		const since = Date.now() - Math.max(at, triedAt);

		if (document.hidden || since < every * 60_000) return;

		void refresh();
	});

	useEffect(() => {
		if (every === 0) return;

		// not with the first paint: the window has other things to do
		const first = setTimeout(look, 5000);
		const timer = setInterval(look, LOOKS_EVERY);
		const seen = () => look();

		document.addEventListener('visibilitychange', seen);

		return () => {
			clearTimeout(first);
			clearInterval(timer);
			document.removeEventListener('visibilitychange', seen);
		};
	}, [every]);
};
