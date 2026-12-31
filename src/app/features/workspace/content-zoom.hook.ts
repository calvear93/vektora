import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useEffectEvent } from 'react';
import { configOf, updateConfigAtom } from '../../store/config.store.ts';
import {
	clampContentZoom,
	clampZoom,
	INTERFACE_ZOOM,
	stepContentZoom,
	wheelZoom,
} from './zoom.model.ts';

/**
 * The zoom of the content, and what changes it: a step larger or smaller, or back to
 * its usual size. It is kept in the settings, so every window follows.
 *
 * @returns the zoom and what sets it
 */
export const useContentZoom = () => {
	const zoom = clampContentZoom(
		useAtomValue(configOf('window'))?.window.contentZoom ?? 1,
	);
	const updateConfig = useSetAtom(updateConfigAtom);
	const set = (change: (zoom: number) => number) =>
		void updateConfig((config) => ({
			...config,
			window: {
				...config.window,
				contentZoom: clampContentZoom(
					change(config.window.contentZoom ?? 1),
				),
			},
		}));

	return {
		zoom,
		reset: () => set(() => 1),
		step: (direction: -1 | 1) =>
			set((now) => stepContentZoom(now, direction)),
	};
};

/**
 * The zoom of the interface, all of the window, and what changes it. It is kept in the
 * settings, so every window follows.
 *
 * @returns the zoom and what sets it
 */
export const useInterfaceZoom = () => {
	const zoom = clampZoom(useAtomValue(configOf('window'))?.window.zoom ?? 1);
	const updateConfig = useSetAtom(updateConfigAtom);
	const set = (change: (zoom: number) => number) =>
		void updateConfig((config) => ({
			...config,
			window: {
				...config.window,
				zoom: clampZoom(change(clampZoom(config.window.zoom))),
			},
		}));

	return {
		zoom,
		reset: () => set(() => 1),
		step: (direction: -1 | 1) =>
			set((now) => now + direction * INTERFACE_ZOOM.step),
	};
};

/**
 * Has the wheel zoom the content while Ctrl (or ⌘) is held over the workspace
 * (`data-workspace`). It is heard before the terminal and the editors, which would
 * scroll; a view with a zoom of its own (`data-own-zoom`, the diagrams) keeps the
 * wheel.
 */
export const useWheelZoom = () => {
	const { step } = useContentZoom();
	const onWheel = useEffectEvent((event: WheelEvent) => {
		const direction = wheelZoom(event);
		const target = event.target as Element | null;

		if (
			!direction ||
			!target?.closest('[data-workspace]') ||
			target.closest('[data-own-zoom]')
		)
			return;

		event.preventDefault();
		event.stopPropagation();
		step(direction);
	});

	useEffect(() => {
		const listener = (event: WheelEvent) => onWheel(event);
		let isArmed = false;
		// a wheel that can be stopped has every scroll of the page wait for the script:
		// it is only heard so while the key that zooms is held
		const arm = (isHeld: boolean) => {
			if (isHeld === isArmed) return;

			isArmed = isHeld;
			if (isHeld)
				document.addEventListener('wheel', listener, {
					capture: true,
					passive: false,
				});
			else
				document.removeEventListener('wheel', listener, {
					capture: true,
				});
		};
		const onKey = (event: KeyboardEvent) =>
			arm(event.ctrlKey || event.metaKey);
		// the key was pressed while another window had the keyboard: the wheel tells
		const onAnyWheel = (event: WheelEvent) => {
			if (event.ctrlKey || event.metaKey) arm(true);
			else arm(false);
		};
		const disarm = () => arm(false);

		globalThis.addEventListener('keydown', onKey, true);
		globalThis.addEventListener('keyup', onKey, true);
		globalThis.addEventListener('blur', disarm);
		document.addEventListener('wheel', onAnyWheel, {
			capture: true,
			passive: true,
		});

		return () => {
			arm(false);
			globalThis.removeEventListener('keydown', onKey, true);
			globalThis.removeEventListener('keyup', onKey, true);
			globalThis.removeEventListener('blur', disarm);
			document.removeEventListener('wheel', onAnyWheel, {
				capture: true,
			});
		};
	}, []);
};
