import { Icon, type IconName } from '#libs/ui-core';
import { type CSSProperties } from 'react';
import { type ExplorerLook } from './explorer-look.model.ts';
import { type FileMark } from './files.model.ts';
import styles from './FilesPanel.module.css';

/** The letter that marks what git says of a file. */
const LETTERS: Record<FileMark, string> = {
	added: 'A',
	conflict: '!',
	deleted: 'D',
	modified: 'M',
	renamed: 'R',
	untracked: 'U',
};

const MARK_ICONS: Record<FileMark, IconName> = {
	added: 'plus',
	conflict: 'alert-triangle',
	deleted: 'minus',
	modified: 'edit',
	renamed: 'arrow-right',
	untracked: 'plus',
};

/**
 * The arrow of what opens and closes in the tree.
 *
 * @param props - which one, and whether it is open
 *
 * @returns the arrow; nothing when the person wants none
 */
export const RowArrow = ({
	arrows,
	isOpen,
}: {
	arrows: ExplorerLook['arrows'];
	isOpen: boolean;
}) => {
	if (arrows === 'none') return null;
	if (arrows === 'chevron')
		return (
			<Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size='xs' />
		);

	return (
		<svg
			aria-hidden
			className={styles.arrow}
			fill='none'
			stroke='currentcolor'
			strokeLinecap='round'
			strokeLinejoin='round'
			strokeWidth='1.8'
			viewBox='0 0 24 24'
		>
			{arrows === 'plus' ? (
				<>
					<rect height='16' rx='2.5' width='16' x='4' y='4' />
					<path d={isOpen ? 'M8 12h8' : 'M12 8v8M8 12h8'} />
				</>
			) : (
				<path
					d={isOpen ? 'm6 9 6 8 6-8z' : 'm9 6 8 6-8 6z'}
					fill='currentcolor'
				/>
			)}
		</svg>
	);
};

/**
 * What git says of a row, at its end. A folder has a dot: something inside it changed.
 *
 * @param props - what it says, and how it is drawn
 *
 * @returns the mark
 */
export const RowMark = ({
	isFolder,
	mark,
	status,
}: {
	isFolder: boolean;
	mark: FileMark;
	status: ExplorerLook['status'];
}) => (
	<span
		aria-hidden
		className={styles.mark}
		data-as={isFolder ? 'dot' : status}
	>
		{isFolder || status === 'dot' ? null : status === 'icon' ? (
			<Icon name={MARK_ICONS[mark]} size='xs' />
		) : (
			LETTERS[mark]
		)}
	</span>
);

/**
 * The lines that say how deep a row is. As branches, each one ends at the last of its level.
 *
 * @param props - how deep it is, and which lines go on when they are branches
 *
 * @returns the guides
 */
export const RowGuides = ({
	depth,
	lines,
}: {
	depth: number;
	lines?: readonly boolean[];
}) => {
	if (depth === 0) return null;
	if (!lines) return <span aria-hidden className={styles.guides} />;

	return lines.map((goesOn, level) => {
		const isLast = level === depth - 1;

		return (
			(goesOn || isLast) && (
				<span
					aria-hidden
					className={styles.branch}
					data-ends={!goesOn || undefined}
					data-last={isLast || undefined}
					// a level is where it is in the row
					key={level}
					style={{ '--level': level } as CSSProperties}
				/>
			)
		);
	});
};
