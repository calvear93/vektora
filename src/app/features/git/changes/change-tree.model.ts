/** A folder of the tree of changes, over what is under it. */
export interface ChangeFolder<File> {
	depth: number;
	/** Every changed file under it, however deep. */
	files: readonly File[];
	isOpen: boolean;
	/** Its name; with those it is the only thing in, `src/app/features`. */
	name: string;
	/** Its path in the repository, with `/` between its parts. */
	path: string;
}

/** A changed file in the tree. */
export interface ChangeLeaf<File> {
	depth: number;
	file: File;
}

/** A row of the changes: a folder, or a file. */
export type ChangeRow<File> = ChangeFolder<File> | ChangeLeaf<File>;

interface Branch<File> {
	files: File[];
	folders: Map<string, Branch<File>>;
}

/** Names in the order a person reads them: `a2` before `a10`. */
const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const branch = <File>(): Branch<File> => ({ files: [], folders: new Map() });

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Every file under a folder, in the order the tree has them. */
const under = <File>({ files, folders }: Branch<File>): File[] => [
	...[...folders.values()].flatMap(under),
	...files,
];

/** The files in their folders, both by name. */
const grow = <File extends { path: string }>(files: readonly File[]) => {
	const root = branch<File>();
	const byName = files.toSorted((one, other) =>
		order.compare(one.path, other.path),
	);

	for (const file of byName) {
		let at = root;

		for (const part of file.path.split('/').slice(0, -1)) {
			const next = at.folders.get(part) ?? branch<File>();

			at.folders.set(part, next);
			at = next;
		}

		at.files.push(file);
	}

	// by the name alone: `a-b` and `a/b` are not told apart by their whole path
	const settle = (some: Branch<File>) => {
		some.folders = new Map(
			[...some.folders].toSorted(([one], [other]) =>
				order.compare(one, other),
			),
		);
		some.files.sort((one, other) =>
			order.compare(nameOf(one.path), nameOf(other.path)),
		);
		for (const next of some.folders.values()) settle(next);
	};

	settle(root);

	return root;
};

/**
 * The changed files as a tree: the folders first, and one that only holds another is
 * told with it, as editors do.
 *
 * @param files - the files
 * @param closed - the paths of the folders that are closed
 *
 * @returns the rows of the tree, from the top; those in a closed folder are left out
 */
export const treeRows = <File extends { path: string }>(
	files: readonly File[],
	closed: ReadonlySet<string>,
): Array<ChangeRow<File>> => {
	const rows: Array<ChangeRow<File>> = [];
	const add = (at: Branch<File>, depth: number, parent: string) => {
		for (const [first, start] of at.folders) {
			let inside = start;
			let name = first;

			while (inside.files.length === 0 && inside.folders.size === 1) {
				const [[next, only]] = inside.folders;

				name += `/${next}`;
				inside = only;
			}

			const path = parent ? `${parent}/${name}` : name;
			const isOpen = !closed.has(path);

			rows.push({ depth, files: under(inside), isOpen, name, path });
			if (isOpen) add(inside, depth + 1, path);
		}

		for (const file of at.files) rows.push({ depth, file });
	};

	add(grow(files), 0, '');

	return rows;
};

/**
 * The files in the order their tree has them, to go through them as they are seen.
 *
 * @param files - the files
 *
 * @returns the same files, in that order
 */
export const treeOrder = <File extends { path: string }>(
	files: readonly File[],
) => under(grow(files));

/**
 * Whether a row is a folder.
 *
 * @param row - the row
 *
 * @returns whether it is
 */
export const isFolder = <File>(
	row: ChangeRow<File>,
): row is ChangeFolder<File> => 'files' in row;
