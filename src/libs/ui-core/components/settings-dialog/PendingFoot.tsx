import { useEffect, useId, useRef, useState } from 'react';
import { type UiTexts } from '../../i18n/en.ts';
import { Icon } from '../../icon/Icon.tsx';
import { ScrollArea } from '../../internal/scroll-area/ScrollArea.tsx';
import { VisuallyHidden } from '../visually-hidden/VisuallyHidden.tsx';
import { Button } from '../button/Button.tsx';
import { type SettingsWords } from './settings-words.ts';
import { type SettingsChange, type SettingsPending } from './SettingsDialog.tsx';
import styles from './SettingsDialog.module.css';

/** For how long it is told at least that they are being applied. */
const LEAST = 600;
/** For how long the button says how it ended. */
const TOLD = 1700;

type Phase = 'busy' | 'done' | 'failed' | 'idle';

/**
 * What the button says: that they are being applied, how it ended, and nothing again.
 *
 * @param isApplying - whether they are being applied
 * @param failed - how many could not be
 *
 * @returns what it says now
 */
const usePhase = (isApplying: boolean, failed: number): Phase => {
	const [phase, setPhase] = useState<Phase>('idle');
	const since = useRef(0);

	if (isApplying && phase !== 'busy') setPhase('busy');

	useEffect(() => {
		if (isApplying) {
			since.current = performance.now();

			return undefined;
		}

		if (phase === 'idle') return undefined;

		const timer = setTimeout(
			() =>
				setPhase(
					phase === 'busy' ? (failed > 0 ? 'failed' : 'done') : 'idle',
				),
			phase === 'busy'
				? Math.max(0, LEAST - (performance.now() - since.current))
				: TOLD,
		);

		return () => clearTimeout(timer);
	}, [failed, isApplying, phase]);

	return phase;
};

const Change = ({
	change: { id, after, before, detail, label, problem, section },
	isBusy,
	onUndo,
	texts,
	words,
}: {
	change: SettingsChange;
	isBusy: boolean;
	onUndo?: (id: string) => void;
	texts: UiTexts['settings'];
	words: SettingsWords;
}) => {
	const from = words.say(label, before, texts);
	const to = words.say(label, after, texts);
	// what holds several values, or a list of the same length, says nothing with them
	const isTold =
		(before !== undefined || after !== undefined) && from !== to;

	return (
		<li className={styles.change} data-problem={problem ? '' : undefined}>
			<span className={styles.changeName}>
				{section && <small>{section} › </small>}
				<span>{label}</span>
			</span>
			{isTold && (
				<span className={styles.changeValues}>
					<s title={from}>{from}</s>
					<Icon name='arrow-right' size='sm' />
					<b title={to}>{to}</b>
				</span>
			)}
			{detail && <span className={styles.changeDetail}>{detail}</span>}
			{problem && (
				<span className={styles.changeProblem}>
					<Icon name='alert-triangle' size='sm' />
					{problem}
				</span>
			)}
			{onUndo && (
				<Button
					aria-label={texts.undoOf(label)}
					className={styles.changeUndo}
					disabled={isBusy}
					icon='undo'
					onClick={() => onUndo(id)}
					size='sm'
					variant='ghost'
				>
					{texts.undo}
				</Button>
			)}
		</li>
	);
};

/**
 * The foot of the window when its changes wait: how many, and with them open which ones,
 * what each was and will be, and the way back of each. However many they are, the list
 * scrolls and what is done with them stays in sight.
 *
 * @returns the foot of the window
 */
export const PendingFoot = ({
	onClose,
	pending: {
		changes,
		isApplying = false,
		onApply,
		onDiscard,
		onUndo,
		problem,
		progress,
	},
	texts,
	words,
}: {
	onClose: () => void;
	pending: SettingsPending;
	texts: UiTexts['settings'];
	words: SettingsWords;
}) => {
	const id = useId();
	const [isOpen, setOpen] = useState(false);
	const failed = changes.filter((change) => change.problem).length;
	const phase = usePhase(isApplying, failed);
	const [total, setTotal] = useState(0);
	const [hadFailed, setHadFailed] = useState(0);
	const count = changes.length;
	const isBusy = phase === 'busy';

	if (isApplying && count > total) setTotal(count);
	if (!isBusy && phase === 'idle' && total !== 0) setTotal(0);
	// what could not be applied is shown with its reason
	if (failed !== hadFailed) {
		setHadFailed(failed);
		if (failed > 0) setOpen(true);
	}

	// once something else is changed, there is something to apply again
	const said = phase === 'done' && count > 0 ? 'idle' : phase;
	const names = {
		busy: texts.applying,
		done: texts.applied,
		failed: texts.applyFailed(failed, Math.max(total, failed)),
		idle: texts.apply,
	} as const;

	return (
		// eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the key is of the buttons and the list in it
		<footer
			className={styles.foot}
			onKeyDown={(event) => {
				// first the list goes, then the window
				if (event.key !== 'Escape' || !isOpen || count === 0) return;

				event.preventDefault();
				event.stopPropagation();
				setOpen(false);
			}}
		>
			{isOpen && count > 0 && (
				<ScrollArea
					aria-label={texts.pending(count)}
					className={styles.queue}
					id={`${id}-queue`}
					role='region'
				>
					<ul className={styles.changes}>
						{changes.map((change) => (
							<Change
								change={change}
								isBusy={isBusy}
								key={change.id}
								onUndo={onUndo}
								texts={texts}
								words={words}
							/>
						))}
					</ul>
				</ScrollArea>
			)}
			<div className={styles.footer} data-pending=''>
				<div className={styles.told}>
					{count > 0 ? (
						<Button
							aria-controls={isOpen ? `${id}-queue` : undefined}
							aria-expanded={isOpen}
							iconEnd={isOpen ? 'chevron-down' : 'chevron-up'}
							onClick={() => setOpen(!isOpen)}
							size='sm'
							variant='ghost'
						>
							<span aria-hidden className={styles.waiting} />
							{texts.pending(count)}
						</Button>
					) : (
						<span className={styles.nothing}>
							{texts.nothingPending}
						</span>
					)}
					{problem && (
						<p className={styles.problem} role='alert'>
							{problem}
						</p>
					)}
				</div>
				{count > 0 && (
					<Button disabled={isBusy} onClick={onDiscard} variant='ghost'>
						{texts.discard}
					</Button>
				)}
				<Button onClick={onClose} variant='outlined'>
					{texts.leave}
				</Button>
				<Button
					className={styles.apply}
					disabled={count === 0 && said === 'idle'}
					loading={isBusy}
					onClick={() => {
						if (count > 0) onApply();
					}}
					outcome={
						said === 'done' || said === 'failed' ? said : undefined
					}
					progress={isApplying ? (progress ?? 0) : isBusy ? 1 : undefined}
				>
					{names[said]}
				</Button>
				<VisuallyHidden role='status'>
					{said === 'idle' ? '' : names[said]}
				</VisuallyHidden>
			</div>
		</footer>
	);
};
