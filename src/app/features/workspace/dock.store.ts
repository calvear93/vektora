import { atom } from 'jotai';
import {
	type BarPlace,
	type Side,
	type ViewId,
} from '../../layout/layout.model.ts';
import { type Zone } from './pane-layout.model.ts';

/** A place in a bar: a half of it and, among what that half has, where. */
export interface BarTarget {
	at: BarPlace;
	side: Side;
	/** Its place among the others, as if it were not there; the end when none. */
	index?: number;
}

/**
 * Where something carried would land if let go: on a pane, at a zone of it, in a bar,
 * among the tabs (`tabs`), as a tab of its own, or out of this window (`window`).
 */
export type DockTarget =
	'tabs' | 'window' | BarTarget | { paneId: string; zone: Zone };

/** Something of the window carried by the pointer: a pane, a tab, or a view. */
export interface Dock {
	/** What is carried, as it is named on what follows the pointer. */
	label: string;
	/** The pane that would move. */
	paneId?: string;
	/** The view that would move: it only goes to a bar. */
	view?: ViewId;
	/** The pointer, in the window. */
	x: number;
	y: number;
	/** It follows the pointer already, as itself: only where it lands is told. */
	hasGhost?: boolean;
	/** What letting it go would do, when it is not told by where it lands. */
	hint?: string;
	/** Where it would land; nothing while it is over no place. */
	target?: DockTarget;
}

/** What is being dragged over the workspace; nothing while nothing is. */
export const dockAtom = atom<Dock | null>(null);
