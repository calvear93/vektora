import { type CSSProperties } from 'react';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { branchesOf, type ExplorerLook } from './explorer-look.model.ts';
import { type FileMark } from './files.model.ts';
import { RowArrow, RowGuides, RowMark } from './RowLook.tsx';
import styles from './FilesPanel.module.css';

interface SampleRow {
	depth: number;
	name: string;
	isChosen?: boolean;
	isFolder?: boolean;
	isOpen?: boolean;
	mark?: FileMark;
}

const ROWS: readonly SampleRow[] = [
	{ depth: 0, isFolder: true, name: 'docs' },
	{ depth: 0, isFolder: true, isOpen: true, mark: 'modified', name: 'src' },
	{ depth: 1, isFolder: true, isOpen: true, name: 'components' },
	{ depth: 2, mark: 'added', name: 'Button.tsx' },
	{ depth: 2, isChosen: true, mark: 'modified', name: 'Card.tsx' },
	{ depth: 1, mark: 'renamed', name: 'main.ts' },
	{ depth: 1, name: 'styles.css' },
	{ depth: 0, mark: 'conflict', name: 'package.json' },
	{ depth: 0, mark: 'untracked', name: 'README.md' },
];

const BRANCHES = branchesOf(ROWS.map(({ depth }) => depth));

/**
 * The explorer in small, as it is chosen: a picture of it, with nothing to press.
 *
 * @param props - what it is called, and how it is drawn
 *
 * @returns explorer sample
 */
export const ExplorerSample = ({
	label,
	look,
}: {
	label: string;
	look: ExplorerLook;
}) => (
	<div
		aria-label={label}
		className={[styles.panel, styles.sample].join(' ')}
		data-explorer-sample=''
		data-guides={look.guides}
		data-rows={look.rows}
		data-selection={look.selection}
		data-tint={look.tint || undefined}
		role='img'
	>
		<div className={styles.tree}>
			{ROWS.map(
				({ depth, isChosen, isFolder, isOpen, mark, name }, index) => (
					<div
						className={styles.row}
						data-chosen={isChosen}
						data-kind={isFolder ? 'dir' : 'file'}
						data-mark={mark}
						key={name}
						style={{ '--depth': depth } as CSSProperties}
					>
						<RowGuides
							depth={depth}
							lines={
								look.guides === 'branches'
									? BRANCHES[index]
									: undefined
							}
						/>
						{isFolder ? (
							<RowArrow
								arrows={look.arrows}
								isOpen={isOpen ?? false}
							/>
						) : (
							look.arrows !== 'none' && (
								<span className={styles.twist} />
							)
						)}
						<FileIcon
							className={styles.icon}
							isFolder={isFolder}
							isOpen={isOpen}
							isOptional
							path={name}
						/>
						<span className={styles.name}>{name}</span>
						{mark && (
							<RowMark
								isFolder={isFolder ?? false}
								mark={mark}
								status={look.status}
							/>
						)}
					</div>
				),
			)}
		</div>
	</div>
);
