import { useSyncExternalStore } from 'react';
import { type IconShape } from './icon.registry.ts';

/** The icons beyond the ones of the kit, by name. */
export type MoreIcons = Readonly<Record<string, readonly IconShape[]>>;

let icons: MoreIcons | undefined;
let reading: Promise<void> | undefined;
const listeners = new Set<() => void>();

const read = async () => {
	try {
		const { default: found } = await import('./more-icons.json');

		icons = found as unknown as MoreIcons;
	} catch {
		// it is tried again the next time one is shown
		reading = undefined;
	}
	for (const listener of listeners) listener();
};

const listen = (listener: () => void) => {
	listeners.add(listener);
	reading ??= read();

	return () => {
		listeners.delete(listener);
	};
};
const listenToNone = () => () => undefined;

/**
 * The icons beyond the kit. They are many: they are read once, the first time something
 * asks for one.
 *
 * @param isNeeded - whether they are asked for
 *
 * @returns the icons; nothing until they are read
 */
export const useMoreIcons = (isNeeded = true) =>
	useSyncExternalStore(isNeeded ? listen : listenToNone, () => icons);
