import { Button, Tooltip, useLocale } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf, updateConfigAtom } from '../../store/config.store.ts';
import { boardAtom } from '../board/boards.store.ts';
import { agoOf } from '../git/git.model.ts';
import { type Pane } from '../workspace/tabs.model.ts';
import { saidAtom } from './prompts.store.ts';
import { usePrompt } from './use-prompt.hook.ts';
import styles from './PinnedPrompt.module.css';

/**
 * The last thing the person asked the agent of a terminal, over it and always in sight,
 * for who wants it: one line that opens to all of it, with a step to the ones before.
 *
 * @param props - pinned prompt props
 * @param props.pane - the pane of the agent
 *
 * @returns pinned prompt; nothing until something is asked, or when it is not wanted
 */
export const PinnedPrompt = ({ pane }: { pane: Pane }) => {
	const texts = useAppTexts().prompts;
	const { locale } = useLocale();
	const { goToPlace } = usePrompt();
	const isWanted =
		useAtomValue(configOf('agents'))?.agents.pinPrompt ?? false;
	const said = useAtomValue(saidAtom)[pane.agent?.id ?? pane.id];
	const updateConfig = useSetAtom(updateConfigAtom);
	const setBoard = useSetAtom(boardAtom);
	const [isWhole, setWhole] = useState(false);
	// how many before the last is on show, while no other is asked
	const [step, setStep] = useState({ back: 0, of: 0 });

	if (!isWanted || !said || said.length === 0) return null;

	const back = step.of === said.length ? step.back : 0;
	const prompt = said[said.length - 1 - back]!;
	const go = (by: number) => setStep({ back: back + by, of: said.length });

	return (
		<aside
			aria-label={texts.pinned}
			className={styles.strip}
			data-pinned-prompt=''
			data-whole={isWhole || undefined}
		>
			<button
				aria-expanded={isWhole}
				className={styles.said}
				onClick={() => setWhole(!isWhole)}
				title={agoOf(new Date(prompt.at).toISOString(), locale)}
				type='button'
			>
				<span className={styles.text}>{prompt.text}</span>
			</button>
			<div className={styles.actions}>
				{said.length > 1 && (
					<>
						<Button
							disabled={back === said.length - 1}
							icon='chevron-up'
							iconOnly
							onClick={() => go(1)}
							size='sm'
							variant='ghost'
						>
							{texts.earlier}
						</Button>
						<Button
							disabled={back === 0}
							icon='chevron-down'
							iconOnly
							onClick={() => go(-1)}
							size='sm'
							variant='ghost'
						>
							{texts.later}
						</Button>
					</>
				)}
				<Tooltip content={texts.goTo} describes={false}>
					<Button
						icon='arrow-up-right'
						iconOnly
						onClick={() => goToPlace(pane.id, prompt.text)}
						size='sm'
						variant='ghost'
					>
						{texts.goTo}
					</Button>
				</Tooltip>
				<Tooltip content={texts.title} describes={false}>
					<Button
						icon='history'
						iconOnly
						onClick={() => setBoard('prompts')}
						size='sm'
						variant='ghost'
					>
						{texts.title}
					</Button>
				</Tooltip>
				<Tooltip content={texts.unpin} describes={false}>
					<Button
						icon='pin-off'
						iconOnly
						onClick={() =>
							void updateConfig((config) => ({
								...config,
								agents: { ...config.agents, pinPrompt: false },
							}))
						}
						size='sm'
						variant='ghost'
					>
						{texts.unpin}
					</Button>
				</Tooltip>
			</div>
		</aside>
	);
};
