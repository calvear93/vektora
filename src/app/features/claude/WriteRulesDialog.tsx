import { Alert, FormDialog, toast } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { DiffView } from '../viewers/diff/DiffView.tsx';
import { writeRulesAtom, type WrittenRules } from './claude.store.ts';
import styles from './Claude.module.css';

export interface WriteRulesDialogProps {
	onClose: () => void;
	written: WrittenRules;
}

/**
 * What changes in the settings of a project when it takes the rules of its harness,
 * line by line, before anything is written.
 *
 * @param props - write rules dialog props
 *
 * @returns write rules dialog
 */
export const WriteRulesDialog = ({
	onClose,
	written,
}: WriteRulesDialogProps) => {
	const texts = useAppTexts().claude;
	const git = useAppTexts().git;
	const write = useSetAtom(writeRulesAtom);

	const submit = async () => {
		if (!(await write(written))) throw new Error(texts.changedMeanwhile);

		toast(texts.movedTo(written.path), { tone: 'success' });
	};

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open
			size='lg'
			submitLabel={texts.write}
			title={texts.write}
		>
			<div className={styles.form}>
				<Alert tone='info'>{texts.writeHint(written.path)}</Alert>
				<div className={styles.diff}>
					<DiffView
						labels={{
							folded: git.review.folded,
							diff: git.diffOf(written.path),
							loading: git.loading,
						}}
						mode='unified'
						modified={written.after}
						original={written.before}
						path={written.path}
					/>
				</div>
			</div>
		</FormDialog>
	);
};
