import { Button, Select, toast, Tooltip } from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { toldPanesAtom } from '../../agents/agents.store.ts';
import { getSession } from '../../terminal/terminal.registry.ts';
import { useGoToPane } from '../../workspace/go-to-pane.hook.ts';
import { lastAgentPanesAtom } from '../git.store.ts';
import { notesText } from './review.model.ts';
import { reviewNotesAtom } from './review.store.ts';
import styles from './DiffPane.module.css';

/**
 * What was written about the changes, and who it is handed to: it is left written in
 * the terminal of an agent, for the person to look at and send.
 *
 * @param props - review notes props
 * @param props.dir - the repository
 *
 * @returns review notes; nothing when nothing was written
 */
export const ReviewNotes = ({ dir }: { dir: string }) => {
	const texts = useAppTexts().git.review;
	const goTo = useGoToPane();
	const [all, setAll] = useAtom(reviewNotesAtom);
	const agents = useAtomValue(toldPanesAtom);
	const last = useAtomValue(lastAgentPanesAtom);
	const [chosen, setChosen] = useState<string>();
	const notes = all.filter((note) => note.dir === dir);
	const agent =
		agents.find(({ id }) => id === chosen) ??
		last
			.map((paneId) => agents.find(({ id }) => id === paneId))
			.find(Boolean) ??
		agents.at(0);

	if (notes.length === 0) return null;

	const clear = () => setAll(all.filter((note) => note.dir !== dir));
	const write = () => {
		const session = agent && getSession(agent.id);

		if (!session) return;

		session.insert(
			notesText(notes, {
				intro: texts.notesIntro,
				removed: texts.removedSide,
			}),
		);
		clear();
		goTo(agent.id);
		toast(texts.writtenTo(agent.title), { tone: 'success' });
	};

	return (
		<footer className={styles.notes}>
			<strong>{texts.notes(notes.length)}</strong>
			<Button onClick={clear} size='sm' variant='ghost'>
				{texts.clearNotes}
			</Button>
			<span className={styles.space} />
			{agent ? (
				<>
					{agents.length > 1 && (
						<Select
							aria-label={texts.toAgent}
							className={styles.agent}
							onChange={(event) =>
								setChosen(event.currentTarget.value)
							}
							size='sm'
							value={agent.id}
						>
							{agents.map(({ id, title }) => (
								<option key={id} value={id}>
									{title}
								</option>
							))}
						</Select>
					)}
					<Tooltip content={texts.writeToAgentHint}>
						<Button
							icon='messages-square'
							onClick={write}
							size='sm'
						>
							{texts.writeToAgent}
						</Button>
					</Tooltip>
				</>
			) : (
				<span className={styles.none}>{texts.noAgents}</span>
			)}
		</footer>
	);
};
