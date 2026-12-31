import { type ReactNode, use } from 'react';
import { createPortal } from 'react-dom';
import { BarSlot } from './bar-slot.context.ts';

/**
 * What a viewer brings to the bar it is under. Each viewer owns its tools and their
 * state; the bar only gives them a place.
 *
 * @param props - the tools
 * @param props.children - the tools
 *
 * @returns the tools, in the bar; in its place, with no bar around
 */
export const BarTools = ({ children }: { children: ReactNode }) => {
	const slot = use(BarSlot);

	if (slot === undefined) return children;

	return slot && createPortal(children, slot);
};
