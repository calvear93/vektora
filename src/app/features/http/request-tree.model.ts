import { type ListedFile, type ListedRequest } from './http-files.store.ts';

/** A row of the tree of requests. */
export type RequestRow =
	| {
			depth: number;
			file: ListedFile;
			id: string;
			index: number;
			kind: 'request';
			request: ListedRequest;
	  }
	| {
			depth: number;
			file: ListedFile;
			id: string;
			isOpen: boolean;
			kind: 'file';
			name: string;
	  }
	| {
			depth: number;
			id: string;
			isOpen: boolean;
			kind: 'folder';
			name: string;
	  };

const plain = (text: string) =>
	text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase();

/** Whether a request has every word of a search: in its name, method or address. */
const matches = (
	file: ListedFile,
	{ method, name, url }: ListedRequest,
	words: readonly string[],
) => {
	const text = plain(`${file.name} ${method} ${name} ${url}`);

	return words.every((word) => text.includes(word));
};

/**
 * The rows of the tree: folders, their files, and the requests of each. A search opens
 * all that has something of it, and leaves the rest out.
 *
 * @param files - the files, in order
 * @param shut - what is folded, by its id
 * @param query - what is searched
 *
 * @returns the rows, in order
 */
export const requestRows = (
	files: readonly ListedFile[],
	shut: ReadonlySet<string>,
	query = '',
): RequestRow[] => {
	const words = plain(query).split(/\s+/u).filter(Boolean);
	const isSearch = words.length > 0;
	const isOpen = (id: string) => isSearch || !shut.has(id);
	const rows: RequestRow[] = [];
	const said = new Set<string>();

	// what is in a folder goes together, and after it what is loose
	const sorted = files.toSorted((a, b) => {
		const [one, two] = [a.name.split('/'), b.name.split('/')];

		for (let at = 0; ; at += 1) {
			const [isLast, isOtherLast] = [
				at === one.length - 1,
				at === two.length - 1,
			];

			if (isLast !== isOtherLast) return isLast ? 1 : -1;

			const order = (one[at] ?? '').localeCompare(
				two[at] ?? '',
				undefined,
				{
					numeric: true,
				},
			);

			if (order !== 0 || isLast) return order;
		}
	});

	for (const file of sorted) {
		const found = file.requests
			.map((request, index) => ({ index, request }))
			.filter(
				({ request }) => !isSearch || matches(file, request, words),
			);

		if (isSearch && found.length === 0) continue;

		const parts = file.name.split('/');
		let isSeen = true;

		for (const [depth, name] of parts.slice(0, -1).entries()) {
			const id = `${parts.slice(0, depth + 1).join('/')}/`;

			if (isSeen && !said.has(id))
				rows.push({
					depth,
					id,
					isOpen: isOpen(id),
					kind: 'folder',
					name,
				});
			said.add(id);
			isSeen &&= isOpen(id);
		}

		if (!isSeen) continue;

		const depth = parts.length - 1;

		rows.push({
			depth,
			file,
			id: file.path,
			isOpen: isOpen(file.path),
			kind: 'file',
			name: parts.at(-1) ?? file.name,
		});

		if (!isOpen(file.path)) continue;

		for (const { index, request } of found)
			rows.push({
				depth: depth + 1,
				file,
				id: `${file.path}#${index}`,
				index,
				kind: 'request',
				request,
			});
	}

	return rows;
};
