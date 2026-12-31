import { errorWords } from '../../../ipc/error-words.ts';
import { Button, Icon, Tooltip } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
	type ClipboardEvent,
	type KeyboardEvent,
	useEffect,
	useId,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { asksAtom } from '../../claude/asks/asks.store.ts';
import { isImage } from '../../drop/drop.model.ts';
import { filesIn, pastedPaths } from '../../drop/field-files.ts';
import { FileIcon } from '../../file-icon/FileIcon.tsx';
import { nameOf, nativePath } from '../../files/files.model.ts';
import { SpelledField } from '../../spelling/SpelledField.tsx';
import { useSpelling } from '../../spelling/spelling.store.ts';
import { giveKeyboard } from '../../terminal/terminal-focus.ts';
import { type Pane } from '../../workspace/tabs.model.ts';
import { agentStatus } from '../agents.model.ts';
import {
	agentActivityAtom,
	claudePanesAtom,
	restingAgentsAtom,
} from '../agents.store.ts';
import { sendMessage } from '../bar/agent-send.ts';
import {
	EMPTY_DRAFT,
	messageOf,
	type Token,
	tokenAt,
	withFiles,
	withToken,
} from './composer.model.ts';
import {
	composersAtom,
	draftAtom,
	draftsAtom,
	enterSendsAtom,
	keepSentAtom,
	sentAtom,
	toggleComposerAtom,
} from './composer.store.ts';
import { type Mention } from '../../suggest/mentions.model.ts';
import { SuggestList } from '../../suggest/SuggestList.tsx';
import { useOffers } from './offers.hook.ts';
import styles from './Composer.module.css';

/** A file that goes with the message: a picture shows what it is of. */
const FileChip = ({
	onRemove,
	path,
	removeLabel,
}: {
	path: string;
	removeLabel: string;
	onRemove: () => void;
}) => {
	const [picture, setPicture] = useState<string>();
	const hasPicture = isImage(path);

	useEffect(() => {
		if (!hasPicture) return;

		let isGone = false;

		void ipc()
			.files.readImage(path)
			.then((url) => {
				if (!isGone) setPicture(url);
			})
			// it is told by its icon then
			.catch(() => undefined);

		return () => {
			isGone = true;
		};
	}, [hasPicture, path]);

	return (
		<li className={styles.chip} title={nativePath(path)}>
			{picture ? (
				<img alt='' src={picture} />
			) : (
				<FileIcon
					fallback={hasPicture ? 'eye' : 'file'}
					path={path}
					size='sm'
				/>
			)}
			<span>{nameOf(path)}</span>
			<button
				aria-label={removeLabel}
				onClick={onRemove}
				title={removeLabel}
				type='button'
			>
				<Icon name='close' size='xs' />
			</button>
		</li>
	);
};

/** Writes in a field as the person would: it can be undone with the keyboard. */
const typeIn = (field: HTMLTextAreaElement, from: number, text: string) => {
	field.focus();
	field.setSelectionRange(from, field.selectionEnd);
	document.execCommand('insertText', false, text);
};

/**
 * A message to the agent of a pane, written in several lines before it is sent: with
 * files and pictures, and what it can be told offered as it is written. What is not sent
 * stays written.
 *
 * @param props - the pane of the agent
 *
 * @returns composer
 */
const OpenComposer = ({ pane }: { pane: Pane }) => {
	const texts = useAppTexts().composer;
	const field = useRef<HTMLTextAreaElement>(null);
	const listId = useId();
	// where the app checks it, the browser does not mark it twice
	const isSpelled = useSpelling('agents', pane.cwd) !== undefined;
	const draft = useAtomValue(draftsAtom)[pane.id] ?? EMPTY_DRAFT;
	const setDraft = useSetAtom(draftAtom);
	const toggle = useSetAtom(toggleComposerAtom);
	const [enterSends, setEnterSends] = useAtom(enterSendsAtom);
	const sent = useAtomValue(sentAtom);
	const keepSent = useSetAtom(keepSentAtom);
	const activity = useAtomValue(agentActivityAtom);
	const isClaude =
		useAtomValue(claudePanesAtom).has(pane.id) ||
		pane.agent?.providerId === 'claude';
	const isAsked = useAtomValue(asksAtom).some(
		({ paneId }) => paneId === pane.id,
	);
	const [token, setToken] = useState<Token>();
	const [chosen, setChosen] = useState(0);
	const [isIn, setIn] = useState(false);
	const [problem, setProblem] = useState<string>();
	// how many messages back is on show, and what was being written before
	const [back, setBack] = useState({ kept: '', step: 0 });
	const cwd = pane.cwd ?? pane.launch.cwd;
	const offers = useOffers(token, pane, cwd, isClaude);
	const at = Math.min(chosen, offers.length - 1);
	const isEmpty = draft.text.trim() === '' && draft.files.length === 0;
	const waitsForWorkers = useAtomValue(restingAgentsAtom).has(
		pane.agent?.id ?? pane.id,
	);
	const isWorking =
		!waitsForWorkers && agentStatus(pane, activity) === 'working';
	const status =
		problem ??
		(isAsked
			? texts.asked
			: isWorking && isClaude
				? texts.queued
				: undefined);

	const write = (text: string) =>
		setDraft({
			paneId: pane.id,
			change: (current) => ({ ...current, text }),
		});
	const look = () => {
		const input = field.current;
		const next =
			input && input.selectionStart === input.selectionEnd
				? tokenAt(input.value, input.selectionStart)
				: undefined;

		setToken((current) => {
			if (
				current?.start !== next?.start ||
				current?.query !== next?.query
			) {
				setChosen(0);
				setIn(false);
			}

			return next;
		});
	};
	const close = () => {
		toggle({ paneId: pane.id, isOpen: false });
		giveKeyboard(pane.id);
	};

	useEffect(() => {
		const input = field.current;

		input?.focus();
		input?.setSelectionRange(input.value.length, input.value.length);
	}, []);

	const choose = (offer: Mention) => {
		const input = field.current;

		if (!token || !input) return;

		const { caret } = withToken(draft.text, token, offer.insert);

		input.setSelectionRange(
			token.start,
			token.start + 1 + token.query.length,
		);
		// a space that is there already is not written twice
		if (
			offer.insert.endsWith(' ') &&
			input.value[input.selectionEnd] === ' '
		)
			input.setSelectionRange(token.start, input.selectionEnd + 1);
		typeIn(input, token.start, offer.insert);
		input.setSelectionRange(caret, caret);
		look();
	};
	const send = () => {
		if (isEmpty || isAsked) return;

		const message = messageOf(draft, cwd);
		const result = sendMessage(pane.id, message);

		if (result !== 'sent')
			return setProblem(result === 'asking' ? texts.asked : texts.gone);

		keepSent(draft.text);
		setDraft({ paneId: pane.id, change: () => EMPTY_DRAFT });
		setBack({ kept: '', step: 0 });
		setToken(undefined);
		field.current?.focus();
	};
	const goBack = (step: number) => {
		const kept = back.step === 0 ? draft.text : back.kept;

		setBack({ kept, step });
		write(step === 0 ? kept : (sent.at(-step) ?? ''));
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		// a letter that is being put together takes its own keys
		if (event.nativeEvent.isComposing) return;

		const { currentTarget: input, key } = event;
		const handled = () => {
			event.preventDefault();
			event.stopPropagation();
		};

		if (offers.length > 0) {
			if (key === 'ArrowDown' || key === 'ArrowUp') {
				handled();
				setIn(true);

				return setChosen(
					(at + (key === 'ArrowDown' ? 1 : -1) + offers.length) %
						offers.length,
				);
			}
			if ((key === 'Enter' && !event.shiftKey) || key === 'Tab') {
				handled();

				return choose(offers[at]);
			}
			if (key === 'Escape') {
				handled();

				return setToken(undefined);
			}
		}

		if (key === 'Escape') {
			handled();

			return close();
		}
		if (key === 'Enter' && !event.altKey) {
			const isWithKey = event.shiftKey || event.ctrlKey || event.metaKey;

			// with the control key it is sent whatever Enter does
			if (event.ctrlKey || event.metaKey || isWithKey !== enterSends) {
				handled();
				send();
			}

			return;
		}

		const isAtStart =
			input.selectionStart === 0 && input.selectionEnd === 0;
		const isBrowsing = back.step > 0;

		if (
			key === 'ArrowUp' &&
			(isAtStart || isBrowsing) &&
			!input.value.slice(0, input.selectionStart).includes('\n') &&
			back.step < sent.length
		) {
			handled();
			goBack(back.step + 1);
		} else if (
			key === 'ArrowDown' &&
			isBrowsing &&
			!input.value.slice(input.selectionEnd).includes('\n')
		) {
			handled();
			goBack(back.step - 1);
		}
	};

	const onPaste = (event: ClipboardEvent) => {
		const files = filesIn(event.clipboardData);

		if (files.length === 0) return;

		event.preventDefault();
		void (async () => {
			try {
				const paths = await pastedPaths(files);

				setDraft({
					paneId: pane.id,
					change: (current) => withFiles(current, paths),
				});
			} catch (error) {
				setProblem(errorWords(error));
			}
		})();
	};

	return (
		<section
			aria-label={texts.title(pane.title)}
			className={styles.composer}
			data-composer={pane.id}
		>
			{offers.length > 0 && (
				<SuggestList
					at={at}
					className={styles.offers}
					id={listId}
					isIn={isIn}
					isOver
					items={offers}
					label={
						token?.kind === 'command' ? texts.commands : texts.files
					}
					onTake={(place) => {
						const offer = offers[place];

						if (offer) choose(offer);
					}}
					word={token?.query ?? ''}
				/>
			)}
			{draft.files.length > 0 && (
				<ul aria-label={texts.attached} className={styles.chips}>
					{draft.files.map((path) => (
						<FileChip
							key={path}
							onRemove={() => {
								setDraft({
									paneId: pane.id,
									change: (current) => ({
										...current,
										files: current.files.filter(
											(one) => one !== path,
										),
									}),
								});
								field.current?.focus();
							}}
							path={path}
							removeLabel={texts.remove(nameOf(path))}
						/>
					))}
				</ul>
			)}
			<SpelledField path={pane.cwd} place='agents' value={draft.text}>
				<textarea
					aria-activedescendant={
						offers.length > 0 ? `${listId}-${at}` : undefined
					}
					aria-autocomplete='list'
					aria-controls={offers.length > 0 ? listId : undefined}
					aria-label={texts.title(pane.title)}
					className={styles.text}
					data-own-offers=''
					onBlur={() => setToken(undefined)}
					onChange={(event) => {
						write(event.currentTarget.value);
						setProblem(undefined);
						if (back.step > 0) setBack({ kept: '', step: 0 });
						look();
					}}
					onKeyDown={onKeyDown}
					onPaste={onPaste}
					onSelect={look}
					placeholder={texts.placeholder}
					ref={field}
					rows={2}
					spellCheck={!isSpelled}
					value={draft.text}
				/>
			</SpelledField>
			<footer className={styles.foot}>
				<Tooltip content={texts.addFile} describes={false}>
					<Button
						icon='plus'
						iconOnly
						onClick={() => {
							const input = field.current;

							if (!input) return;

							const before = input.value.slice(
								0,
								input.selectionStart,
							);

							typeIn(
								input,
								input.selectionStart,
								/(?:^|\s)$/u.test(before) ? '@' : ' @',
							);
							look();
						}}
						size='sm'
						variant='ghost'
					>
						{texts.addFile}
					</Button>
				</Tooltip>
				<span
					className={styles.status}
					data-tone={problem || isAsked ? 'warning' : undefined}
					role='status'
				>
					{status}
				</span>
				<button
					className={styles.keys}
					onClick={() => {
						setEnterSends(!enterSends);
						field.current?.focus();
					}}
					title={texts.swapKeys}
					type='button'
				>
					{enterSends ? texts.enterSends : texts.shiftSends}
				</button>
				<Button
					icon='close'
					iconOnly
					onClick={close}
					size='sm'
					variant='ghost'
				>
					{texts.close}
				</Button>
				<Button
					disabled={isEmpty || isAsked}
					onClick={send}
					size='sm'
					variant='solid'
				>
					{texts.send}
				</Button>
			</footer>
		</section>
	);
};

/**
 * Where a message to an agent is written, while it is open.
 *
 * @param props - the pane of the agent
 *
 * @returns the message; nothing while it is closed
 */
export const Composer = ({ pane }: { pane: Pane }) =>
	useAtomValue(composersAtom).has(pane.id) ? (
		<OpenComposer pane={pane} />
	) : null;
