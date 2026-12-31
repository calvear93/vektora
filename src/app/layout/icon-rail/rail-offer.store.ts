import { atom } from 'jotai';
import {
	configAtom,
	configInfoAtom,
	updateConfigAtom,
} from '../../store/config.store.ts';
import { DEFAULT_LAYOUT, FORMER_LAYOUT } from '../layout.model.ts';
import { layoutAtom } from '../layout.store.ts';

/** Where the tabs were before the rail was given; nothing once it was answered. */
export const railOfferAtom = atom<string | null>(null);

/**
 * Gives the rail of icons to who had the app before it, once: whatever they choose
 * after is theirs. A person who opens the app for the first time is told nothing.
 */
export const offerRailAtom = atom(null, async (get, set) => {
	const window = get(configAtom)?.window;

	if (!window || window.railOffered) return;
	// a file of settings that could not be read is not written over for this
	if (get(configInfoAtom)?.error) return;

	// at the side was what the app did by itself: it was never written down
	const before = window.tabs === 'rail' ? 'side' : window.tabs;

	await set(updateConfigAtom, (config) => ({
		...config,
		window: { ...config.window, railOffered: true, tabs: 'rail' },
	}));
	if (get(configInfoAtom)?.isNew === false) set(railOfferAtom, before);
});

/** Puts the tabs and the views back where they were. */
export const takeRailBackAtom = atom(null, async (get, set) => {
	const tabs = get(railOfferAtom);
	const isUsual =
		JSON.stringify(get(layoutAtom)) === JSON.stringify(DEFAULT_LAYOUT);

	set(railOfferAtom, null);
	if (tabs)
		await set(updateConfigAtom, (config) => ({
			...config,
			window: {
				...config.window,
				tabs,
				// moved by the person, they are where the person wants them
				...(isUsual && { layout: FORMER_LAYOUT }),
			},
		}));
});
