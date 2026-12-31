import { Button, Field, FormDialog, Input } from '#libs/ui-core';
import { useRef } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type HarnessRoot } from '../../ipc/ipc.model.ts';
import styles from './HarnessDialog.module.css';

export interface HarnessFolderDialogProps {
	/** The folder in the form; none, no form. */
	root: HarnessRoot | undefined;
	onClose: () => void;
	/** Asks the person for a folder and gives the one they chose. */
	onPick: (take: (path: string) => Promise<unknown>) => Promise<void>;
	onSave: (root: HarnessRoot) => Promise<unknown>;
}

/**
 * The settings of a folder harnesses are looked for in: where it is, and which of its
 * sub-folders count.
 *
 * @param props - harness folder dialog props
 *
 * @returns harness folder dialog
 */
export const HarnessFolderDialog = ({
	onClose,
	onPick,
	onSave,
	root,
}: HarnessFolderDialogProps) => {
	const texts = useAppTexts().agentSettings;
	const path = useRef<HTMLInputElement>(null);

	return (
		<FormDialog
			key={root?.path ?? 'none'}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={async (data) => {
				await onSave({
					path: String(data.get('path') ?? '').trim(),
					pattern: String(data.get('pattern') ?? '').trim(),
				});
				onClose();
			}}
			open={root !== undefined}
			title={texts.folderTitle}
		>
			{root && (
				<div className={styles.form}>
					<Field label={texts.folder} required>
						<Input
							defaultValue={root.path}
							name='path'
							ref={path}
							required
							spellCheck={false}
						/>
					</Field>
					<div>
						<Button
							icon='folder'
							onClick={() =>
								void onPick((picked) => {
									if (path.current)
										path.current.value = picked;

									return Promise.resolve();
								})
							}
							size='sm'
							variant='outlined'
						>
							{texts.browse}
						</Button>
					</div>
					<Field
						hint={texts.patternHint}
						label={texts.pattern}
						optional
					>
						<Input
							defaultValue={root.pattern}
							name='pattern'
							placeholder={texts.patternPlaceholder}
							spellCheck={false}
						/>
					</Field>
				</div>
			)}
		</FormDialog>
	);
};
