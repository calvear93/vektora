import { isWholePath, joinPath, parentOf } from '../../files/files.model.ts';
import { slugFor } from '../../viewers/http/http-edit.model.ts';

/**
 * Where an example is: its path is said from the folder of the file of its request.
 *
 * @param file - the file of the request
 * @param path - the path of the example, as written
 *
 * @returns its whole path
 */
export const exampleAt = (file: string, path: string) => {
	if (isWholePath(path)) return path;

	const folders = parentOf(file).split('/');

	for (const part of path.replaceAll('\\', '/').split('/'))
		if (part === '..') folders.pop();
		else if (part !== '.' && part !== '') folders.push(part);

	return folders.slice(1).reduce(joinPath, folders[0] ?? '');
};

/**
 * A name for the file of an example, that no other of its request has.
 *
 * @param example - what it is of
 * @param example.extension - the kind of file it is
 * @param example.name - the name of the request
 * @param example.status - the status it was answered with
 * @param example.taken - the paths of the ones there are
 *
 * @returns the name, with its status in it
 */
export const exampleName = ({
	extension,
	name,
	status,
	taken,
}: {
	extension: string;
	name: string;
	status: number;
	taken: readonly string[];
}) => {
	const names = new Set(
		taken.map((path) => path.replace(/^\.\//u, '').toLowerCase()),
	);
	const base = `${slugFor(name, [])}.${status}`;

	for (let at = 1; ; at += 1) {
		const count = at === 1 ? '' : `-${at}`;
		const file = `${base}${count}.${extension}`;

		if (!names.has(file.toLowerCase())) return file;
	}
};
