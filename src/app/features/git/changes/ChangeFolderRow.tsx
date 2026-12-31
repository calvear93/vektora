import { Icon, type VirtualRowProps } from '#libs/ui-core';
import { type CSSProperties, type ReactNode } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { FileIcon } from '../../file-icon/FileIcon.tsx';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { type ChangeFolder } from './change-tree.model.ts';
import styles from './Changes.module.css';

export interface ChangeFolderRowProps {
	folder: ChangeFolder<unknown>;
	/** Its place in the list. */
	row: VirtualRowProps;
	/** What can be done with all that is in it, at the end of the row. */
	children?: ReactNode;
	/** The same, and more, with a right click. */
	menu?: MenuItem[];
	onToggle: (path: string, isOpen: boolean) => void;
}

/**
 * A folder in the tree of changes: a press opens or closes it, and so do the arrows to
 * the sides.
 *
 * @param props - change folder row props
 *
 * @returns change folder row
 */
export const ChangeFolderRow = ({
	children,
	folder: { depth, files, isOpen, name, path },
	menu,
	onToggle,
	row,
}: ChangeFolderRowProps) => {
	const texts = useAppTexts().git;

	return (
		<li
			{...row}
			className={styles.folder}
			style={{ '--depth': depth } as CSSProperties}
		>
			<button
				aria-expanded={isOpen}
				className={styles.open}
				onClick={() => onToggle(path, !isOpen)}
				onContextMenu={
					menu && ((event) => showMenu(event, menu, { label: name }))
				}
				onKeyDown={(event) => {
					const wanted = { ArrowLeft: false, ArrowRight: true }[
						event.key
					];

					if (wanted === undefined || wanted === isOpen) return;

					event.preventDefault();
					onToggle(path, wanted);
				}}
				title={path}
				type='button'
			>
				<Icon className={styles.arrow} name='chevron-right' size='sm' />
				<FileIcon isFolder isOpen={isOpen} path={path} />
				<span className={styles.name}>{name}</span>
				<span
					aria-label={texts.changedFiles(files.length)}
					className={styles.count}
				>
					{files.length}
				</span>
			</button>
			{children && <span className={styles.actions}>{children}</span>}
		</li>
	);
};
