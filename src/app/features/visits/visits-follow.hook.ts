import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useEffectEvent, useRef } from 'react';
import { isViewId } from '../../layout/layout.model.ts';
import { shownInBarsAtom } from '../../layout/layout.store.ts';
import { sessionReadyAtom } from '../workspace/workspace.store.ts';
import { visitKey } from './visits.model.ts';
import { hereAtom, visitAtom } from './visits.store.ts';

/**
 * Notes where the person goes: the pane that takes the keys and what it has on show, a
 * view when it opens, and one that was open already when it is used.
 */
export const useVisits = () => {
	const here = useAtomValue(hereAtom);
	const isReady = useAtomValue(sessionReadyAtom);
	const shown = useAtomValue(shownInBarsAtom).filter(isViewId).join(' ');
	const visit = useSetAtom(visitAtom);
	const key = here && visitKey(here);
	const before = useRef<string | null>(null);
	const seeHere = useEffectEvent(() => {
		if (here) visit(here);
	});

	useEffect(() => {
		if (isReady) seeHere();
	}, [isReady, key]);

	const seeViews = useEffectEvent(() => {
		const now = shown.split(' ').filter(isViewId);
		const opened = now.find(
			(view) => !before.current?.split(' ').includes(view),
		);

		// the ones the app opens with are not somewhere the person went
		if (before.current !== null && opened) visit({ view: opened });
		before.current = shown;
	});

	useEffect(() => {
		if (isReady) seeViews();
	}, [isReady, shown]);

	const see = useEffectEvent(({ target }: Event) => {
		if (!isReady || !(target instanceof Element)) return;

		const view = target
			.closest('[data-bar-half]')
			?.getAttribute('data-view');

		if (view && isViewId(view)) visit({ view }, true);
		else if (target.closest('[data-pane-frame]')) seeHere();
	});

	useEffect(() => {
		const listening = new AbortController();
		const options = { signal: listening.signal };

		document.addEventListener('focusin', see, options);
		document.addEventListener('pointerdown', see, options);

		return () => listening.abort();
	}, []);
};
