import { type FolderLook } from '../../ipc/ipc.model.ts';
import { isTabColor, type TabLook } from './tabs.model.ts';

/**
 * A folder as it is compared: one way of writing its bars, with none at its end, and
 * without capitals where the system makes no difference.
 *
 * @param path - the folder
 *
 * @returns its key
 */
export const folderKey = (path: string) => {
	const isWindows = /^[a-z]:|\\/iu.test(path);
	const plain = path.replaceAll('\\', '/').replace(/(?<=[^/])\/+$/u, '');

	return isWindows ? plain.toLowerCase() : plain;
};

/**
 * The look that was kept for a folder itself.
 *
 * @param looks - the ones that were kept
 * @param path - the folder
 *
 * @returns the look; nothing when it has none
 */
export const ownLook = (looks: readonly FolderLook[], path: string) =>
	looks.find((look) => folderKey(look.path) === folderKey(path));

/**
 * How a tab opened in a folder looks: as the folder does, or the nearest one over it
 * that has a look.
 *
 * @param looks - the ones that were kept
 * @param path - the folder the tab opens in
 *
 * @returns what it says of the tab, and nothing of what it does not say
 */
export const lookOfFolder = (
	looks: readonly FolderLook[],
	path: string | undefined,
): TabLook => {
	if (!path) return {};

	const key = folderKey(path);
	const [nearest] = looks
		.filter((look) => {
			const over = folderKey(look.path);

			return (
				look.path !== '' &&
				(key === over ||
					key.startsWith(over.endsWith('/') ? over : `${over}/`))
			);
		})
		.toSorted((one, other) => other.path.length - one.path.length);

	if (!nearest) return {};

	return {
		...(nearest.avatar && { avatar: nearest.avatar }),
		...(isTabColor(nearest.color) && { color: nearest.color }),
		...(nearest.icon && { icon: nearest.icon }),
		...(nearest.name && { name: nearest.name }),
	};
};

/**
 * Forgets the look of a folder; the ones over it and under it stay.
 *
 * @param looks - the ones that were kept
 * @param path - the folder
 *
 * @returns the ones that are left
 */
export const forgetLook = (looks: readonly FolderLook[], path: string) =>
	looks.filter((look) => folderKey(look.path) !== folderKey(path));

/**
 * Keeps the look of a folder, in the place of the one it had.
 *
 * @param looks - the ones that were kept
 * @param look - the folder and its look
 *
 * @returns the ones to keep
 */
export const keepLook = (
	looks: readonly FolderLook[],
	look: FolderLook,
): FolderLook[] => [...forgetLook(looks, look.path), look];
