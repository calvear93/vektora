import { atomWithStorage } from 'jotai/utils';

/** How documents are looked at, in every window: what is beside them, and their ground. */
export const pdfLookAtom = atomWithStorage(
	'vektora.pdf-look',
	{ hasSide: true, isDark: false },
	undefined,
	{ getOnInit: true },
);
