import { useEffect, useState } from 'react';
import { type FontFamily } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';

/**
 * The fonts installed on this computer. They are read when the settings open: the list
 * is not kept while they are closed.
 *
 * @returns the fonts; none until they are read
 */
export const useInstalledFonts = () => {
	const [fonts, setFonts] = useState<FontFamily[]>([]);

	useEffect(() => {
		let isCurrent = true;

		const load = async () => {
			const installed = await ipc()
				.fontsList()
				.catch(() => []);

			if (isCurrent) setFonts(installed);
		};

		void load();

		return () => {
			isCurrent = false;
		};
	}, []);

	return fonts;
};
