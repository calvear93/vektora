import { createContext } from 'react';

/**
 * Where a viewer puts what it brings to the bar of its shell: nothing while the bar is
 * not there yet, and undefined with no bar around.
 */
export const BarSlot = createContext<HTMLElement | null | undefined>(undefined);
