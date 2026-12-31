import { useStore } from 'jotai';
import { useEffect, useEffectEvent } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type ToDo } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { driveAtom, lastKeyAtom, logDrivenAtom } from './drive.store.ts';

/**
 * Does what Claude asks from the terminals of this window. The core checked what it is
 * given and asked the person when they have to say yes; another window answers for its
 * own terminals.
 */
export const useDrive = () => {
	const texts = useAppTexts().drive;
	const store = useStore();

	const act = useEffectEvent(async (todo: ToDo) => {
		const isHere = store
			.get(workspaceAtom)
			.tabs.some(({ panes }) =>
				panes.some(({ id }) => id === todo.paneId),
			);

		if (!isHere) return;
		if (todo.step === 'done' || todo.step === 'refused')
			return store.set(logDrivenAtom, { state: todo.step, todo });

		try {
			const told = await store.set(driveAtom, {
				texts: texts.pointed,
				todo,
			});

			if (todo.step === 'do')
				store.set(logDrivenAtom, { state: 'done', todo });
			await ipc().drive.done(todo.id, told);
		} catch (error) {
			store.set(logDrivenAtom, { state: 'failed', todo });
			await ipc().drive.done(todo.id, {
				error: error instanceof Error ? error.message : String(error),
			});
		}
	});

	useEffect(() => {
		const listening = ipc().drive.onDo((todo) => void act(todo));
		const isOver = new AbortController();

		// what Claude shows does not take the person away from what they write
		window.addEventListener(
			'keydown',
			() => store.set(lastKeyAtom, Date.now()),
			{ capture: true, signal: isOver.signal },
		);

		return () => {
			isOver.abort();
			void listening.then((stop) => stop());
		};
	}, [store]);
};
