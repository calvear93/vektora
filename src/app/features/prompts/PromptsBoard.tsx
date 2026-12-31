import { errorWords } from '../../ipc/error-words.ts';
import {
	Board,
	Button,
	EmptyState,
	Input,
	SegmentedControl,
	Select,
	Switch,
	toast,
	Tooltip,
	useDialogs,
	useLocale,
	VirtualList,
	type VirtualListHandle,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
	type KeyboardEvent,
	lazy,
	Suspense,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Prompt } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { AccountMark } from '../claude/accounts/AccountMark.tsx';
import { MAIN_ACCOUNT } from '../claude/accounts/accounts.model.ts';
import { accountsAtom } from '../claude/accounts/accounts.store.ts';
import { BoardItem, chooseByKey } from '../board/BoardList.tsx';
import { boardAtom } from '../board/boards.store.ts';
import { fileName } from '../git/git.model.ts';
import { closeSettingsAtom } from '../settings/settings-draft.store.ts';
import {
	kindOf,
	type PromptKind,
	promptTitle,
	promptWords,
} from './prompt-kind.model.ts';
import { PromptKindChips, PromptMark } from './PromptKindChips.tsx';
import { byDay, findPrompts, type PromptRow } from './prompts.model.ts';
import {
	promptKindsAtom,
	promptScopeAtom,
	saidAtom,
	withClaudePromptsAtom,
} from './prompts.store.ts';
import { usePrompt } from './use-prompt.hook.ts';
import styles from './PromptsBoard.module.css';

// what draws Markdown is heavy, and most of what is read here is a line
const PlanText = lazy(async () => {
	const { PlanText: Text } = await import('../claude/asks/PlanText.tsx');

	return { default: Text };
});

const NONE: Prompt[] = [];

const EVERY_ACCOUNT = '*';

/** What tells one from the others: two can be told in the same instant. */
const keyOf = ({ at, text }: Prompt) => `${at}:${text}`;

const rowKey = (row: PromptRow) =>
	'day' in row ? `day:${row.day}` : keyOf(row);

/**
 * Everything the person asked the agents, to find it and use it again: it is left
 * written for the agent at hand, copied, or gone to where it was said.
 *
 * @returns prompts board
 */
export const PromptsBoard = () => {
	const { accounts: accountTexts, prompts: texts } = useAppTexts();
	const accounts = useAtomValue(accountsAtom);
	/** The account whose prompts are on show; of all of them, until one is chosen. */
	const [account, setAccount] = useState<string>(EVERY_ACCOUNT);
	const { locale } = useLocale();
	const dialogs = useDialogs();
	const { goToPlace, pane, paneOf, reuse } = usePrompt();
	const [board, setBoard] = useAtom(boardAtom);
	const closeSettings = useSetAtom(closeSettingsAtom);
	const [scope, setScope] = useAtom(promptScopeAtom);
	const [withClaude, setWithClaude] = useAtom(withClaudePromptsAtom);
	const said = useAtomValue(saidAtom);
	const kinds = useAtomValue(promptKindsAtom);
	const [asked, setPrompts] = useState<Prompt[] | null>(null);
	const [replies, setReplies] = useState(NONE);
	const [query, setQuery] = useState('');
	const [chosenKey, setChosenKey] = useState('');
	const [round, setRound] = useState(0);
	const list = useRef<VirtualListHandle>(null);
	const isOpen = board === 'prompts';

	useEffect(() => {
		if (!isOpen) return;

		let isCurrent = true;

		ipc()
			.prompts.list(withClaude)
			.then((all) => {
				if (isCurrent) setPrompts(all);
			})
			.catch((error: unknown) => {
				toast(errorWords(error), { tone: 'danger' });
				if (isCurrent) setPrompts([]);
			});

		return () => {
			isCurrent = false;
		};
	}, [isOpen, round, said, withClaude]);

	// what Claude said is in its own logs, which are large: only the ones of this folder
	// are read, unless all are asked for
	const folder =
		scope === 'all' ? undefined : (pane?.cwd ?? pane?.launch.cwd);

	useEffect(() => {
		if (!isOpen) return;

		let isCurrent = true;

		const read = async () => {
			try {
				const all = withClaude
					? await ipc().prompts.replies(folder)
					: NONE;

				if (isCurrent) setReplies(all);
			} catch (error) {
				toast(errorWords(error), { tone: 'danger' });
				if (isCurrent) setReplies(NONE);
			}
		};

		void read();

		return () => {
			isCurrent = false;
		};
	}, [folder, isOpen, round, said, withClaude]);

	const prompts = useMemo(
		() =>
			asked && replies.length > 0
				? [...asked, ...replies].toSorted((a, b) => b.at - a.at)
				: asked,
		[asked, replies],
	);
	const session = pane && said[pane.agent?.id ?? pane.id]?.at(-1)?.session;
	// with no session at hand there is none to narrow to
	const reach = scope === 'session' && !session ? 'folder' : scope;
	const cwd = pane?.cwd ?? pane?.launch.cwd;
	const dayName = useMemo(
		() => new Intl.DateTimeFormat(locale, { dateStyle: 'full' }),
		[locale],
	);
	// thousands, each looked at to tell what it is: only when something changes
	const { counts, found, rows } = useMemo(() => {
		const count: Record<PromptKind, number> = {
			agent: 0,
			claude: 0,
			command: 0,
			person: 0,
			system: 0,
		};
		const some = findPrompts(prompts ?? NONE, query, reach, {
			cwd,
			session,
		}).filter((prompt) => {
			const { accountId = MAIN_ACCOUNT } = prompt;

			if (account !== EVERY_ACCOUNT && accountId !== account)
				return false;

			const kind = kindOf(prompt);

			count[kind] += 1;

			return kinds.includes(kind);
		});

		return {
			counts: count,
			found: some,
			rows: byDay(some, (at) => dayName.format(at)),
		};
	}, [account, cwd, dayName, kinds, prompts, query, reach, session]);

	if (!isOpen) return null;

	const at = Math.max(
		found.findIndex((prompt) => keyOf(prompt) === chosenKey),
		0,
	);
	const chosen = found.at(at);
	const chosenKind = chosen && kindOf(chosen);
	const isPage = chosenKind === 'agent' || chosenKind === 'claude';
	// what another agent told is not to be said again, nor is it on the screen so
	const isMine = chosenKind === 'person' || chosenKind === 'command';
	const home = chosen && chosenKind !== 'agent' && paneOf(chosen.session);
	const when = new Intl.DateTimeFormat(locale, {
		dateStyle: 'full',
		timeStyle: 'short',
	});
	const hour = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
	// what goes to a tab leaves the settings too, when it was opened over them
	const leave = () => {
		setBoard(null);

		return closeSettings();
	};
	const takeIt = async () => {
		if (!chosen || !isMine) return;

		if (await leave()) reuse(promptWords(chosen.text));
	};
	const handleKey = (event: KeyboardEvent) => {
		if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
			event.preventDefault();

			return void takeIt();
		}

		chooseByKey(event, found.length, at, (index) => {
			setChosenKey(keyOf(found[index]!));
			list.current?.reveal(rows.indexOf(found[index]!));
		});
	};
	const forget = async (which: readonly number[]) => {
		const isSure = await dialogs.confirm({
			confirmLabel: which.length > 0 ? texts.remove : texts.clear,
			icon: 'trash',
			title: which.length > 0 ? texts.removeTitle : texts.clearTitle,
			tone: 'danger',
			message:
				which.length > 0 ? texts.removeMessage : texts.clearMessage,
		});

		if (!isSure) return;

		await ipc()
			.prompts.forget(which)
			.catch((error: unknown) =>
				toast(errorWords(error), { tone: 'danger' }),
			);
		setRound((count) => count + 1);
	};

	return (
		<Board
			foot={
				chosen && (
					<>
						{/* what Claude said is only in its own logs */}
						{chosenKind !== 'claude' && (
							<Button
								icon='trash'
								iconOnly
								onClick={() => void forget([chosen.at])}
								size='sm'
								variant='ghost'
							>
								{texts.remove}
							</Button>
						)}
						<span className={styles.space} />
						{home && (
							<Button
								icon='arrow-up-right'
								onClick={async () => {
									if (await leave())
										goToPlace(
											home.id,
											isPage
												? promptTitle(chosen.text, true)
												: chosen.text,
										);
								}}
								size='sm'
								variant='ghost'
							>
								{texts.goTo}
							</Button>
						)}
						<Button
							icon='copy'
							onClick={() =>
								void navigator.clipboard
									.writeText(promptWords(chosen.text))
									.then(() => toast(texts.copied))
									.catch(() => undefined)
							}
							size='sm'
							variant='outlined'
						>
							{texts.copy}
						</Button>
						{isMine && (
							<Tooltip
								content={
									pane
										? texts.useIn(pane.title)
										: texts.noAgent
								}
								describes={false}
							>
								<Button
									disabled={!pane}
									icon='edit'
									onClick={takeIt}
									size='sm'
								>
									{texts.use}
								</Button>
							</Tooltip>
						)}
					</>
				)
			}
			icon='message-square-text'
			onOpenChange={() => setBoard(null)}
			open
			side={
				<>
					<div
						className={styles.list}
						onKeyDown={handleKey}
						role='presentation'
					>
						<VirtualList
							aria-label={texts.title}
							handle={list}
							itemKey={rowKey}
							items={rows}
							renderRow={(prompt, row) =>
								'day' in prompt ? (
									<li {...row} className={styles.day}>
										<h3>{prompt.day}</h3>
									</li>
								) : (
									<li {...row} className={styles.row}>
										<BoardItem
											className={styles.item}
											leading={
												<PromptMark
													kind={kindOf(prompt)}
												/>
											}
											detail={[
												hour.format(prompt.at),
												fileName(prompt.cwd),
											]
												.filter(Boolean)
												.join(', ')}
											isChosen={
												keyOf(prompt) ===
												(chosen && keyOf(chosen))
											}
											onClick={() =>
												setChosenKey(keyOf(prompt))
											}
											onDoubleClick={takeIt}
											title={
												<span
													className={styles.line}
													data-kind={kindOf(prompt)}
												>
													{promptTitle(
														prompt.text,
														/^(?:agent|claude)$/u.test(
															kindOf(prompt),
														),
													)}
												</span>
											}
										/>
									</li>
								)
							}
						/>
					</div>
					<Switch
						checked={withClaude}
						className={styles.also}
						onChange={() => setWithClaude(!withClaude)}
						size='sm'
					>
						{texts.withClaude}
					</Switch>
				</>
			}
			sideLabel={texts.title}
			size='xl'
			title={texts.title}
			tools={
				<>
					<div className={styles.find}>
						<Input
							aria-label={texts.find}
							clearable
							onChange={(event) => {
								setQuery(event.target.value);
								setChosenKey('');
							}}
							onKeyDown={handleKey}
							placeholder={texts.find}
							size='sm'
							value={query}
						/>
					</div>
					<PromptKindChips counts={counts} />
					<SegmentedControl
						aria-label={texts.scope}
						onValueChange={setScope}
						options={[
							...(session
								? [
										{
											label: texts.scopes.session,
											value: 'session' as const,
										},
									]
								: []),
							{
								label: texts.scopes.folder,
								value: 'folder' as const,
							},
							{ label: texts.scopes.all, value: 'all' as const },
						]}
						size='sm'
						value={reach}
					/>
					{accounts.length > 0 && (
						<Select
							aria-label={accountTexts.account}
							onChange={(event) => setAccount(event.target.value)}
							options={[
								{
									label: accountTexts.every,
									value: EVERY_ACCOUNT,
								},
								{
									label: accountTexts.main,
									value: MAIN_ACCOUNT,
								},
								...accounts.map(({ id, label }) => ({
									label,
									value: id,
								})),
							]}
							value={account}
						/>
					)}
					<Button
						icon='trash'
						iconOnly
						onClick={() => void forget([])}
						size='sm'
						variant='ghost'
					>
						{texts.clearTitle}
					</Button>
				</>
			}
		>
			{chosen ? (
				<article className={styles.prompt}>
					<header className={styles.head}>
						<PromptMark kind={chosenKind!} />
						<div>
							<h3>
								{chosenKind === 'agent'
									? texts.report
									: texts.kinds[chosenKind!]}
							</h3>
							<p className={styles.when}>
								{when.format(new Date(chosen.at))}
								{chosen.cwd && <span>{chosen.cwd}</span>}
								<AccountMark id={chosen.accountId} isNamed />
							</p>
						</div>
					</header>
					{isPage ? (
						<Suspense fallback={null}>
							<PlanText
								cwd={chosen.cwd}
								key={keyOf(chosen)}
								name={
									chosenKind === 'agent'
										? texts.report
										: texts.kinds.claude
								}
								text={promptWords(chosen.text)}
							/>
						</Suspense>
					) : (
						<p className={styles.text} data-kind={chosenKind}>
							{promptWords(chosen.text)}
						</p>
					)}
				</article>
			) : (
				prompts && (
					<EmptyState
						className={styles.empty}
						icon='message-square-text'
						title={
							prompts.length > 0 ? texts.noneFound : texts.none
						}
					>
						{texts.hint}
					</EmptyState>
				)
			)}
		</Board>
	);
};
