import { ChoiceDialog, type ChoiceOption, toast } from '#libs/ui-core';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { updateConfigAtom } from '../../store/config.store.ts';
import { useSaveAll } from '../viewers/save-all.hook.ts';
import { type CloseQuestion } from './close-guard.model.ts';
import { ClosingTabs } from './ClosingTabs.tsx';
import { useGoToPane } from './go-to-pane.hook.ts';
import {
	answerCloseAtom,
	closeQuestionsAtom,
	closeWindowAtom,
	workspaceAtom,
} from './workspace.store.ts';
import styles from './ClosingTabs.module.css';

type Answer = 'close' | 'never' | 'save';

/**
 * Asks before closing cuts something short: a terminal at work, an agent, a window
 * with many tabs, or one with changes that are not saved. It shows which tabs would
 * close, and goes to any of them instead. It also listens for the window being asked to
 * close, by its button or by the system.
 *
 * @returns the question, while there is one
 */
export const ClosePrompt = () => {
	const texts = useAppTexts().closing;
	const [next] = useAtomValue(closeQuestionsAtom);
	const answer = useSetAtom(answerCloseAtom);
	const closeWindow = useSetAtom(closeWindowAtom);
	const updateConfig = useSetAtom(updateConfigAtom);
	const goToPane = useGoToPane();
	const store = useStore();
	const saveAll = useSaveAll();
	// the last one stays drawn while its dialog leaves
	const [shown, setShown] = useState<CloseQuestion>();
	// answered, and what it asked for is being done
	const [answered, setAnswered] = useState<CloseQuestion>();
	const settling = useRef<CloseQuestion>(undefined);

	if (next && next !== shown) setShown(next);

	useEffect(() => {
		const listening = ipc().window.onCloseRequested(() => closeWindow());

		return () => void listening.then((stop) => stop());
	}, [closeWindow]);

	if (!shown) return null;

	const settle = async (question: CloseQuestion, chosen: Answer) => {
		settling.current = question;
		setAnswered(question);

		// what could not be saved keeps the window open, with the reason
		const left =
			chosen === 'save'
				? await saveAll(
						store
							.get(workspaceAtom)
							.tabs.flatMap(({ panes }) => panes)
							.map(({ id }) => id),
					)
				: [];

		if (left.length > 0)
			toast(texts.stillUnsaved(left.join(', ')), { tone: 'danger' });
		if (chosen === 'never')
			await updateConfig((config) => ({
				...config,
				window: { ...config.window, confirmClose: 'never' },
			}));

		answer(question, left.length === 0);
	};

	const options: ChoiceOption<Answer>[] = [];

	if (shown.unsaved?.length)
		options.push(
			{ label: texts.save, value: 'save' },
			{ label: texts.discard, tone: 'danger', value: 'close' },
		);
	else {
		// offered where the question is about the window: a tab at work is always worth
		// asking for
		if (shown.kind === 'window')
			options.push({ label: texts.never, value: 'never' });

		options.push({
			label: texts.confirm[shown.kind],
			tone: 'danger',
			value: 'close',
		});
	}

	return (
		<ChoiceDialog
			className={styles.dialog}
			onChoose={(chosen) => void settle(shown, chosen)}
			// it asks to close after an answer too: that one goes its own way
			onOpenChange={() => {
				if (settling.current !== shown) answer(shown, false);
			}}
			open={next !== undefined && next !== answered}
			options={options}
			title={texts.title[shown.kind]}
			tone='warning'
		>
			<ClosingTabs
				onGo={(paneId) => {
					answer(shown, false);
					goToPane(paneId);
				}}
				question={shown}
			/>
		</ChoiceDialog>
	);
};
