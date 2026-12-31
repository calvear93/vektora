import { Button, useDialogs } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type DbConnectionInfo } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { dbErrorDetail, dbErrorLine, dbErrorOf, dbErrorText } from '../engines.ts';
import { countEdits } from './edit.model.ts';
import { dropEditsAtom, editsAtom, saveEditsAtom } from './edits.store.ts';
import styles from './Edit.module.css';
import queryStyles from '../query/QueryPane.module.css';

export interface EditBarProps {
	connection: DbConnectionInfo;
	/** How many rows come before the ones on show. */
	offset?: number;
	paneId: string;
	/** Goes to a row, by its place in the result. */
	onGoTo: (place: number) => void;
	/** They were saved: the rows are to be read again. */
	onSaved: () => void;
}

const Statements = ({
	place,
	statements,
}: {
	/** What is said of where they go, when others depend on it. */
	place?: string;
	statements: readonly string[];
}) => (
	<>
		{place && <p>{place}</p>}
		<ul className={queryStyles.waiting}>
			{statements.map((text, index) => (
				<li key={index}>
					<code>{text}</code>
				</li>
			))}
		</ul>
	</>
);

/**
 * What was changed of the rows and is not saved: how much, the statements it would be made
 * with, and what saves it or lets it go. In production they are always shown before.
 *
 * @param props - edit bar props
 *
 * @returns edit bar; nothing while nothing was changed
 */
export const EditBar = ({
	connection,
	offset = 0,
	onGoTo,
	onSaved,
	paneId,
}: EditBarProps) => {
	const { errors, query, rowEdit: texts } = useAppTexts().data;
	const state = useAtomValue(editsAtom)[paneId];
	const drop = useSetAtom(dropEditsAtom);
	const save = useSetAtom(saveEditsAtom);
	const dialogs = useDialogs();

	if (!state) return null;

	const { ask, edits, isSaving = false, problem } = state;
	/** The statements; what is wrong with them is read in their place. */
	const read = async () => {
		try {
			return {
				isGood: true,
				statements: await ipc().data.editText(connection.engine, ask),
			};
		} catch (error) {
			return {
				isGood: false,
				statements: [dbErrorLine(dbErrorOf(error), errors)],
			};
		}
	};
	const show = async () => {
		const { statements } = await read();

		await dialogs.alert({
			message: <Statements statements={statements} />,
			title: texts.sqlTitle,
		});
	};
	const keep = async () => {
		if (connection.production) {
			const { isGood, statements } = await read();

			if (!isGood) return show();

			const isSure = await dialogs.confirm({
				confirmLabel: texts.save,
				message: (
					<Statements
						place={query.inProduction(connection.name)}
						statements={statements}
					/>
				),
				title: texts.confirmTitle(statements.length),
				tone: 'danger',
			});

			if (!isSure) return;
		}
		if (await save(paneId)) onSaved();
	};
	const detail = problem && dbErrorDetail(problem.error);

	return (
		<div aria-label={texts.title} className={styles.bar} role='group'>
			{problem ? (
				<p className={styles.problem} role='alert'>
					{problem.error.code !== 'saveUnknown' && (
						<strong>{texts.nothingSaved} </strong>
					)}
					{problem.place !== undefined && (
						<>
							<button
								onClick={() => onGoTo(problem.place!)}
								type='button'
							>
								{texts.rowOf(offset + problem.place + 1)}
							</button>
							{': '}
						</>
					)}
					{dbErrorText(problem.error, errors)}
					{detail && ` ${detail}`}
				</p>
			) : (
				<p aria-live='polite'>{texts.pending(countEdits(edits))}</p>
			)}
			<Button onClick={() => void show()} size='sm' variant='ghost'>
				{texts.showSql}
			</Button>
			<Button
				disabled={isSaving}
				onClick={() => drop(paneId)}
				size='sm'
				variant='ghost'
			>
				{texts.discard}
			</Button>
			<Button
				disabled={isSaving}
				icon='save'
				onClick={() => void keep()}
				size='sm'
			>
				{isSaving ? texts.saving : texts.save}
			</Button>
		</div>
	);
};
