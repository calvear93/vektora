import { Button, Input } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import styles from './ConnectionDialog.module.css';

/**
 * The path of a file, written or chosen with the dialog of the system.
 *
 * @param props - file path props; what a `Field` gives goes to the text
 *
 * @returns file path
 */
export const FilePath = ({
	name,
	onPath,
	path,
	...control
}: {
	name: string;
	onPath: (path: string) => void;
	path: string;
	placeholder?: string;
	required?: boolean;
}) => {
	const texts = useAppTexts().data.connection;

	return (
		<span className={styles.file}>
			<Input
				{...control}
				name={name}
				onChange={(event) => onPath(event.target.value)}
				spellCheck={false}
				value={path}
			/>
			<Button
				icon='folder-open'
				iconOnly
				onClick={() =>
					void ipc()
						.filePick()
						.then((picked) => {
							if (picked) onPath(picked);
						})
						// the path can still be written
						.catch(() => undefined)
				}
				title={texts.browse}
				type='button'
				variant='outlined'
			>
				{texts.browse}
			</Button>
		</span>
	);
};
