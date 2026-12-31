import { FileIcon } from '../../file-icon/FileIcon.tsx';
import {
	Alert,
	Button,
	Dialog,
	EmptyState,
	Spinner,
	toast,
	Tooltip,
	useDialogs,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { type Clash } from '../../../ipc/ipc.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { activeProviderAtom } from '../../agents/agents.store.ts';
import { diffText } from '../../diff-engine/diff.model.ts';
import {
	type Choice,
	hasMarks,
	linesFor,
	linesIn,
	type Merge,
	mergeTexts,
	settleEasy,
} from '../../diff-engine/merge.model.ts';
import { keepEnds } from '../../diff-engine/take.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { onDemand } from '../../system/on-demand.tsx';
import {
	type Decision,
	firstResult,
	linesAtFirst,
	type Result,
	type Settling,
} from '../../viewers/merge/merge-result.model.ts';
import {
	type ChosenOfSide,
	type MergeHandle,
	type MergeSide,
} from '../../viewers/merge/MergeViewer.tsx';
import {
	type Conflict,
	fileFolder,
	fileName,
	type Resolution,
} from '../git.model.ts';
import {
	gitTurnAtom,
	gitViewAtom,
	reason,
	refreshGitAtom,
} from '../git.store.ts';
import { BarTools } from '../../viewers/shell/BarTools.tsx';
import { ViewerShell } from '../../viewers/shell/ViewerShell.tsx';
import { ToolButton } from '../ToolButton.tsx';
import {
	draftOf,
	keepDraftAtom,
	mergeDraftsAtom,
	mergeLookAtom,
	type ShownConflict,
	shownConflictAtom,
} from './merge.store.ts';
import styles from './MergePane.module.css';

// the editor is a chunk of its own: nothing of it loads before there is a conflict
const MergeViewer = onDemand(
	async () =>
		(await import('../../viewers/merge/MergeViewer.tsx')).MergeViewer,
);

/** With less room than this, in pixels, the sides go inside of each conflict. */
const NARROW = 860;

/** How long after a change the draft is kept. */
const KEEP = 400;

/** How many lines the bar of a conflict takes. */
const BAR = 1.9;

/** How many lines around a conflict an AI tool is told. */
const TOLD = 25;

/** The names of files that may keep secrets: an AI tool is not asked about them. */
const PRIVATE =
	/(?:^|[/\\])(?:\.env[^/\\]*|\.npmrc|\.netrc|\.pypirc|id_(?:ecdsa|ed25519|rsa)[^/\\]*|credentials[^/\\]*|[^/\\]+\.(?:asc|cer|crt|der|jks|kdbx|key|keystore|p12|pem|pfx|ppk))$/iu;

interface Loaded {
	of: ShownConflict;
	conflict?: Conflict;
	error?: string;
}

/** The names both sides are told by. */
const namesOf = (
	{ ours, theirs }: Conflict,
	texts: { ours: string; theirs: string },
): Record<MergeSide, string> => ({
	ours: ours.name || texts.ours,
	theirs: theirs.name || texts.theirs,
});

interface SettlingFileProps {
	conflict: Conflict;
	/** The buttons that go in the bar of every conflict. */
	files: ReactNode;
	onResolve: (resolution: Resolution) => Promise<boolean>;
}

/**
 * A conflict of a file that is not merged by lines: one side took it away, or it is not
 * text. One of the two is kept, or none.
 *
 * @param props - settling file props
 *
 * @returns whole conflict
 */
const WholeConflict = ({ conflict, files, onResolve }: SettlingFileProps) => {
	const texts = useAppTexts().git.mergeView;
	const names = namesOf(conflict, texts);
	const { kind, ours, path, theirs, whole } = conflict;
	const isGone = { ours: ours.text === null, theirs: theirs.text === null };
	const hasBoth = kind === 'bothModified' || kind === 'bothAdded';
	const text = ours.text ?? theirs.text;

	return (
		<div className={styles.root}>
			<ViewerShell
				actions={files}
				folder={fileFolder(path)}
				hint={path}
				name={fileName(path)}
				path={path}
			>
				<div className={styles.whole}>
					<h2>{texts.kinds[kind](names.ours, names.theirs)}</h2>
					{whole === 'submodule' ? (
						<p>{texts.submodule}</p>
					) : (
						<>
							{whole && <p>{texts.whole}</p>}
							<div className={styles.choices}>
								{(['ours', 'theirs'] as const).map(
									(side) =>
										(hasBoth || !isGone[side]) &&
										kind !== 'bothDeleted' && (
											<Button
												icon='file'
												key={side}
												onClick={() =>
													void onResolve({
														kind: side,
													})
												}
												variant='outlined'
											>
												{texts.keepFile(names[side])}
											</Button>
										),
								)}
								{!hasBoth && (
									<Button
										icon='trash'
										onClick={() =>
											void onResolve({ kind: 'delete' })
										}
										variant='outlined'
									>
										{texts.deleteFile}
									</Button>
								)}
							</div>
							{!whole && text !== null && !hasBoth && (
								<pre className={styles.preview}>{text}</pre>
							)}
						</>
					)}
				</div>
			</ViewerShell>
		</div>
	);
};

interface Asked {
	clash: Clash;
	index: number;
	answer?: string;
	error?: string;
	isWaiting?: boolean;
}

interface AskDialogProps {
	asked: Asked;
	onAccept: (lines: string[]) => void;
	onClose: () => void;
	onSend: () => void;
}

/**
 * What an AI tool is asked about a conflict: first what would be sent, and then what it
 * proposes. Neither happens without the person.
 *
 * @param props - ask dialog props
 *
 * @returns ask dialog
 */
const AskDialog = ({ asked, onAccept, onClose, onSend }: AskDialogProps) => {
	const texts = useAppTexts().git;
	const { answer, clash, error, isWaiting } = asked;
	const parts = [
		{ name: texts.mergeView.baseTitle, text: clash.base },
		{ name: clash.oursName, text: clash.ours },
		{ name: clash.theirsName, text: clash.theirs },
	];

	return (
		<Dialog
			labels={{ close: texts.review.keepMine }}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			open
			size='lg'
			title={
				answer === undefined
					? texts.mergeView.askTitle
					: texts.mergeView.askResult
			}
			footer={
				answer === undefined ? (
					<Button
						disabled={isWaiting}
						icon='sparkles'
						onClick={onSend}
					>
						{isWaiting
							? texts.mergeView.asking
							: texts.mergeView.askSend}
					</Button>
				) : (
					<Button
						icon='check'
						onClick={() => onAccept(answer.split('\n'))}
					>
						{texts.mergeView.askAccept}
					</Button>
				)
			}
		>
			<div className={styles.asked}>
				{error && <Alert tone='danger'>{error}</Alert>}
				{answer === undefined ? (
					<>
						<p>{texts.mergeView.askHint}</p>
						{parts.map(
							({ name, text }) =>
								text !== null && (
									<section key={name}>
										<h3>{name}</h3>
										<pre>{text}</pre>
									</section>
								),
						)}
						<details>
							<summary>
								{texts.review.folded(
									[clash.before, clash.after]
										.filter(Boolean)
										.flatMap((text) => text.split('\n'))
										.length,
								)}
							</summary>
							<pre>{`${clash.before}\n…\n${clash.after}`}</pre>
						</details>
					</>
				) : (
					<pre>{answer}</pre>
				)}
			</div>
		</Dialog>
	);
};

interface LineConflictProps extends SettlingFileProps {
	shown: ShownConflict;
}

/** What each conflict of a merge is, in the order they are in the file. */
const conflictsOf = (merge: Merge) =>
	merge.regions.flatMap(({ kind }, index) =>
		kind === 'conflict' ? [index] : [],
	);

/**
 * A conflict settled line by line: what each side says, and the result between them.
 *
 * @param props - line conflict props
 *
 * @returns line conflict
 */
const LineConflict = ({
	conflict,
	files,
	onResolve,
	shown,
}: LineConflictProps) => {
	const all = useAppTexts().git;
	const texts = all.mergeView;
	const store = useStore();
	const config = useAtomValue(configOf('git', 'terminal'));
	const provider = useAtomValue(activeProviderAtom);
	const keepDraft = useSetAtom(keepDraftAtom);
	const [look, setLook] = useAtom(mergeLookAtom);
	const root = useRef<HTMLDivElement>(null);
	const viewer = useRef<MergeHandle>(null);
	const keeping = useRef<ReturnType<typeof setTimeout>>(undefined);
	/** What is to be kept and is not yet. */
	const unkept = useRef<() => void>(undefined);
	const [isNarrow, setNarrow] = useState(false);
	const [current, setCurrent] = useState<number>();
	const [asked, setAsked] = useState<Asked | null>(null);
	const [isApplying, setApplying] = useState(false);
	const { path } = conflict;
	const names = namesOf(conflict, texts);
	const merge = useMemo(
		() =>
			mergeTexts(
				conflict.base,
				conflict.ours.text ?? '',
				conflict.theirs.text ?? '',
			),
		[conflict],
	);
	const of = `${conflict.currentId}|${conflict.ours.text?.length}|${conflict.theirs.text?.length}`;
	const start = useMemo(() => {
		const draft = draftOf(store.get(mergeDraftsAtom), shown, of);

		// a draft of another merge does not fit this one
		return draft?.starts.length === merge.regions.length
			? {
					lines: draft.lines,
					result: {
						decided: new Map(draft.decided),
						starts: draft.starts,
					} as Result,
				}
			: firstResult(merge);
	}, [merge, of, shown, store]);
	const [now, setNow] = useState(start);
	const conflicts = useMemo(() => conflictsOf(merge), [merge]);
	const { decided } = now.result;
	const left = conflicts.filter((index) => !decided.has(index));
	const easy = left.flatMap((index) => {
		const found = settleEasy(merge, merge.regions[index]);

		return found
			? [{ how: 'easy' as const, index, lines: found.lines }]
			: [];
	});
	const isEdited = conflict.current !== null && !hasMarks(conflict.current);
	const canAsk =
		config?.git.mergeProposals === true &&
		provider !== undefined &&
		!PRIVATE.test(path);

	useLayoutEffect(() => {
		const element = root.current;

		if (!element) return;

		const observer = new ResizeObserver(([{ contentRect }]) =>
			setNarrow(contentRect.width < NARROW),
		);

		observer.observe(element);

		return () => observer.disconnect();
	}, []);

	// what was decided a moment ago is kept when the pane goes, not dropped: the
	// person closed it with the conflict halfway
	useEffect(
		() => () => {
			clearTimeout(keeping.current);
			unkept.current?.();
		},
		[],
	);

	const changed = (lines: string[], result: Result) => {
		setNow({ lines, result });
		clearTimeout(keeping.current);
		unkept.current = () => {
			unkept.current = undefined;
			keepDraft(
				shown,
				// what is typed out of the conflicts decides none, and is work all the same
				result.decided.size === 0 &&
					lines.join('\n') === firstResult(merge).lines.join('\n')
					? null
					: {
							decided: [...result.decided],
							lines,
							of,
							starts: [...result.starts],
						},
			);
		};
		keeping.current = setTimeout(() => unkept.current?.(), KEEP);
	};

	const goTo = (index: number | undefined) => {
		if (index === undefined) return;

		setCurrent(index);
		viewer.current?.goTo(index);
	};

	const step = (by: -1 | 1) => {
		const at = current === undefined ? -1 : conflicts.indexOf(current);

		goTo(
			at === -1
				? (left.at(0) ?? conflicts.at(0))
				: conflicts[(at + by + conflicts.length) % conflicts.length],
		);
	};

	const settle = (settlings: Settling[]) => {
		viewer.current?.settle(settlings);

		// the next one that is not settled is what comes now
		if (settlings.length === 1 && settlings[0].how) {
			const { index } = settlings[0];
			const others = left.filter((other) => other !== index);
			const next = others.find((other) => other > index) ?? others.at(0);

			if (next === undefined) {
				setCurrent(index);
			} else {
				requestAnimationFrame(() => goTo(next));
			}
		}
	};
	const take = (index: number, how: Choice) =>
		settle([
			{ how, index, lines: linesFor(merge, merge.regions[index], how) },
		]);
	const reopen = (index: number) =>
		settle([
			{
				how: null,
				index,
				lines: linesAtFirst(merge, merge.regions[index]),
			},
		]);

	const apply = async () => {
		if (left.length > 0 || isApplying) return goTo(left.at(0));

		const text = now.lines.join('\n');

		if (hasMarks(text))
			return void toast(texts.leftMarks, { tone: 'warning' });

		setApplying(true);
		clearTimeout(keeping.current);

		const isDone = await onResolve({
			expected: conflict.currentId,
			kind: 'text',
			text: keepEnds(
				text,
				conflict.current ?? conflict.ours.text ?? '',
				diffText,
			),
		});

		setApplying(false);
		// settled: there is nothing halfway to keep, now or when the pane goes
		if (isDone) {
			unkept.current = undefined;
			keepDraft(shown, null);
		}
	};

	const ask = (index: number) => {
		const { base, ours, theirs } = merge.regions[index];
		const said = (lines: string[]) => lines.join('\n');

		setAsked({
			index,
			clash: {
				after: said(merge.ours.texts.slice(ours.to, ours.to + TOLD)),
				base:
					conflict.base === null
						? null
						: said(linesIn(merge.base, base)),
				before: said(
					merge.ours.texts.slice(
						Math.max(0, ours.from - TOLD),
						ours.from,
					),
				),
				ours: said(linesIn(merge.ours, ours)),
				oursName: names.ours,
				theirs: said(linesIn(merge.theirs, theirs)),
				theirsName: names.theirs,
			},
		});
	};
	const send = async () => {
		if (!asked || !provider) return;

		setAsked({ ...asked, error: undefined, isWaiting: true });

		const next = await ipc()
			.git.mergeProposal(shown.dir, path, provider.id, asked.clash)
			.then(
				(answer) => ({ answer }),
				(error: unknown) => ({ error: reason(error) }),
			);

		// it was closed meanwhile: nothing is shown over what the person does
		setAsked((held) =>
			held?.index === asked.index
				? { ...asked, ...next, isWaiting: false }
				: held,
		);
	};

	const said = (how: Decision) =>
		how === 'ours' || how === 'theirs' ? names[how] : texts.decided[how];
	const headOf = useMemo(
		() => (index: number, result: Result) => {
			if (result.decided.has(index)) return BAR;

			const { base, ours, theirs } = merge.regions[index];
			const size = (part: { from: number; to: number }) =>
				part.to - part.from + 1.2;

			return (
				BAR +
				(look.hasBase ? size(base) : 0) +
				(isNarrow ? size(ours) + size(theirs) : 0)
			);
		},
		[isNarrow, look.hasBase, merge],
	);

	const renderHead = (index: number) => {
		const how = decided.get(index);
		const at = conflicts.indexOf(index) + 1;
		const { base, ours, theirs } = merge.regions[index];
		const quoted = how
			? []
			: [
					...(look.hasBase
						? [
								{
									lines: linesIn(merge.base, base),
									name: texts.baseTitle,
								},
							]
						: []),
					...(isNarrow
						? [
								{
									lines: linesIn(merge.ours, ours),
									name: names.ours,
								},
								{
									lines: linesIn(merge.theirs, theirs),
									name: names.theirs,
								},
							]
						: []),
				];

		return (
			<>
				<div className={styles.head}>
					<strong>{texts.conflict(at, conflicts.length)}</strong>
					{how ? (
						<>
							<span className={styles.how}>{said(how)}</span>
							<span className={styles.space} />
							<button onClick={() => reopen(index)} type='button'>
								{texts.reopen}
							</button>
						</>
					) : (
						<>
							<span className={styles.space} />
							<button
								onClick={() => take(index, 'ours')}
								title={texts.arrowOf(names.ours)}
								type='button'
							>
								{names.ours}
							</button>
							<button
								onClick={() => take(index, 'theirs')}
								title={texts.arrowOf(names.theirs)}
								type='button'
							>
								{names.theirs}
							</button>
							<button
								onClick={(event) =>
									showMenu(
										event.currentTarget,
										[
											{
												id: 'ours-theirs',
												icon: MENU_ICONS.takeBoth,
												label: texts.bothOrder(
													names.ours,
													names.theirs,
												),
												onSelect: () =>
													take(index, 'oursTheirs'),
											},
											{
												id: 'theirs-ours',
												icon: MENU_ICONS.takeBoth,
												label: texts.bothOrder(
													names.theirs,
													names.ours,
												),
												onSelect: () =>
													take(index, 'theirsOurs'),
											},
										],
										{ label: texts.both },
									)
								}
								type='button'
							>
								{texts.both}
							</button>
							<button
								onClick={() => take(index, 'base')}
								type='button'
							>
								{texts.none}
							</button>
							{canAsk && (
								<button
									data-gives
									onClick={() => ask(index)}
									title={texts.ask}
									type='button'
								>
									{texts.ask}
								</button>
							)}
						</>
					)}
				</div>
				{quoted.map(({ lines, name }) => (
					<div className={styles.quoted} key={name}>
						<span>{name}</span>
						<pre>{lines.join('\n')}</pre>
					</div>
				))}
			</>
		);
	};

	const insert = (chosen: ChosenOfSide) => {
		const { from, side, to } = chosen;
		const index = merge.regions.findIndex(
			(region) =>
				region.kind === 'conflict' &&
				from < region[side].to &&
				to >= region[side].from,
		);

		if (index === -1) return;

		const part = merge.regions[index][side];
		const lines = merge[side].texts.slice(
			Math.max(from, part.from),
			Math.min(to + 1, part.to),
		);
		const before = decided.has(index)
			? (viewer.current?.linesOf(index) ?? [])
			: [];

		viewer.current?.settle([
			{ how: 'manual', index, lines: [...before, ...lines] },
		]);
		setCurrent(index);
	};

	const options: MenuItem[] = [
		{
			id: 'base',
			checked: look.hasBase,
			icon: MENU_ICONS.base,
			disabled: conflict.base === null,
			label: texts.base,
			onSelect: () => setLook({ ...look, hasBase: !look.hasBase }),
		},
		{
			id: 'folds',
			checked: !look.hasFolds,
			icon: MENU_ICONS.folded,
			label: texts.folds,
			onSelect: () => setLook({ ...look, hasFolds: !look.hasFolds }),
		},
		{ type: 'separator' },
		{
			id: 'start-over',
			disabled: decided.size === 0,
			icon: MENU_ICONS.reset,
			label: texts.startOver,
			onSelect: () =>
				viewer.current?.settle(
					merge.regions.map((region, index) => ({
						how: null,
						index,
						lines: linesAtFirst(merge, region),
					})),
				),
		},
	];

	const onKeyDown = (event: KeyboardEvent) => {
		const index = current ?? left.at(0);
		const choose = (how: Choice) =>
			event.altKey && index !== undefined
				? () => take(index, how)
				: undefined;
		const run = {
			0: choose('base'),
			1: choose('ours'),
			2: choose('theirs'),
			3: choose('oursTheirs'),
			Enter:
				event.ctrlKey || event.metaKey ? () => void apply() : undefined,
			F7: () => step(event.shiftKey ? -1 : 1),
		}[event.key];

		if (!run) return;

		// its keys are its own here: Alt with a number is no tab to go to
		event.preventDefault();
		event.stopPropagation();
		run();
	};

	return (
		<div
			aria-label={fileName(path)}
			className={styles.root}
			onKeyDownCapture={onKeyDown}
			ref={root}
			role='group'
		>
			<ViewerShell
				actions={
					<>
						{files}
						<Tooltip content={texts.applyHint}>
							<Button
								className={styles.apply}
								disabled={left.length > 0 || isApplying}
								icon='check'
								onClick={() => void apply()}
								size='sm'
							>
								{texts.apply}
							</Button>
						</Tooltip>
					</>
				}
				folder={fileFolder(path)}
				hint={path}
				menu={options}
				menuLabel={texts.options}
				name={fileName(path)}
				path={path}
			>
				<BarTools>
					{easy.length > 0 && (
						<Tooltip content={texts.easyHint}>
							<Button
								icon='wand-sparkles'
								onClick={() => viewer.current?.settle(easy)}
								size='sm'
								variant='outlined'
							>
								{texts.easy(easy.length)}
							</Button>
						</Tooltip>
					)}
					<ToolButton
						icon='undo'
						label={texts.undo}
						onClick={() => viewer.current?.undo()}
					/>
					<ToolButton
						icon='redo'
						label={texts.redo}
						onClick={() => viewer.current?.redo()}
					/>
					<span className={styles.pager}>
						<ToolButton
							hint={`${texts.previous} (Shift+F7)`}
							icon='chevron-up'
							label={texts.previous}
							onClick={() => step(-1)}
						/>
						<span
							className={styles.left}
							data-done={left.length === 0 || undefined}
						>
							{texts.left(left.length)}
						</span>
						<ToolButton
							hint={`${texts.next} (F7)`}
							icon='chevron-down'
							label={texts.next}
							onClick={() => step(1)}
						/>
					</span>
				</BarTools>
				{isEdited && (
					<Alert tone='warning'>
						<span className={styles.edited}>
							{texts.currentHint}
							<Button
								onClick={() => {
									const { currentId, current: text } =
										conflict;

									if (text !== null)
										void onResolve({
											expected: currentId,
											kind: 'text',
											text,
										});
								}}
								size='sm'
								variant='outlined'
							>
								{texts.current}
							</Button>
						</span>
					</Alert>
				)}
				{!isNarrow && (
					<div className={styles.names}>
						<span title={conflict.ours.detail}>
							<strong>{names.ours}</strong> {conflict.ours.detail}
						</span>
						<span>
							<strong>{texts.result}</strong>
						</span>
						<span title={conflict.theirs.detail}>
							<strong>{names.theirs}</strong>{' '}
							{conflict.theirs.detail}
						</span>
					</div>
				)}
				<div className={styles.viewer}>
					<MergeViewer
						current={current}
						hasFolds={look.hasFolds}
						hasSides={!isNarrow}
						headOf={headOf}
						labels={{
							folded: all.review.folded,
							ours: names.ours,
							result: texts.result,
							theirs: names.theirs,
						}}
						merge={merge}
						onChange={changed}
						onPick={setCurrent}
						path={path}
						ref={viewer}
						renderArrow={(index, side) =>
							!decided.has(index) && (
								<button
									aria-label={texts.arrowOf(names[side])}
									className={styles.arrow}
									onClick={() => take(index, side)}
									title={texts.arrowOf(names[side])}
									type='button'
								>
									{side === 'ours' ? '»' : '«'}
								</button>
							)
						}
						renderChosen={(chosen) => (
							<Button
								icon='plus'
								onClick={() => insert(chosen)}
								size='sm'
							>
								{texts.insert}
							</Button>
						)}
						renderHead={renderHead}
						start={start}
					/>
				</div>
				{asked && (
					<AskDialog
						asked={asked}
						onAccept={(lines) => {
							settle([
								{ how: 'claude', index: asked.index, lines },
							]);
							setAsked(null);
						}}
						onClose={() => setAsked(null)}
						onSend={() => void send()}
					/>
				)}
			</ViewerShell>
		</div>
	);
};

/**
 * Where conflicts are settled: a file at a time, with the names the person knows both
 * sides by. Nothing reaches the file until it is applied.
 *
 * @param props - merge pane props
 * @param props.dir - the repository it was opened for
 *
 * @returns merge pane
 */
export const MergePane = ({ dir }: { dir: string }) => {
	const texts = useAppTexts().git;
	const dialogs = useDialogs();
	const status = useAtomValue(gitViewAtom)?.status;
	const [chosen, setChosen] = useAtom(shownConflictAtom);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const [turn, setTurn] = useState(0);
	const refresh = useSetAtom(refreshGitAtom);
	const setGitTurn = useSetAtom(gitTurnAtom);
	const waiting = (status?.files ?? []).filter(({ conflict }) => conflict);
	const root = status?.root ?? dir;
	const first = waiting.at(0)?.path;
	const isThere = waiting.some(({ path }) => path === chosen?.path);
	const path = isThere ? chosen?.path : first;
	const shown = useMemo(
		() => (path === undefined ? null : { dir: root, path }),
		[path, root],
	);

	useEffect(() => {
		if (!shown) return;

		let isCurrent = true;

		void ipc()
			.git.conflict(shown.dir, shown.path)
			.then(
				(conflict) => ({ conflict, of: shown }),
				(error: unknown) => ({ error: reason(error), of: shown }),
			)
			.then((next) => {
				if (isCurrent) setLoaded(next);
			});

		return () => {
			isCurrent = false;
		};
	}, [shown, turn]);

	const conflict = loaded?.of === shown ? loaded?.conflict : undefined;
	const error = loaded?.of === shown ? loaded?.error : undefined;

	const read = async () => {
		setGitTurn((now) => now + 1);
		await refresh(true);
	};

	const resolve = async (resolution: Resolution) => {
		if (!shown) return false;

		try {
			const isDone = await ipc().git.resolve(
				shown.dir,
				shown.path,
				resolution,
			);

			if (isDone)
				toast(
					waiting.length > 1
						? texts.mergeView.applied
						: texts.mergeView.continueHint,
					{ tone: 'success' },
				);
			else {
				toast(texts.mergeView.changedMeanwhile, { tone: 'warning' });
				setTurn((now) => now + 1);
			}

			await read();

			return isDone;
		} catch (caught) {
			toast(reason(caught), { tone: 'danger' });

			return false;
		}
	};

	const skip = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.mergeView.skip,
			message: texts.mergeView.skipMessage,
			title: texts.mergeView.skipTitle,
			tone: 'danger',
		});

		if (!isSure) return;

		await ipc()
			.git.act(root, { kind: 'skip' })
			.then(
				() => toast(texts.mergeView.skipped, { tone: 'success' }),
				(caught: unknown) => toast(reason(caught), { tone: 'danger' }),
			);
		await read();
	};

	const files = (
		<>
			{status?.operation === 'rebase' && (
				<Button onClick={() => void skip()} size='sm' variant='ghost'>
					{texts.mergeView.skip}
				</Button>
			)}
			{waiting.length > 1 && (
				<Button
					icon='list'
					onClick={(event) =>
						showMenu(
							event.currentTarget,
							waiting.map((file) => ({
								id: file.path,
								checked: file.path === path,
								label: file.path,
								leading: <FileIcon path={file.path} />,
								onSelect: () =>
									setChosen({ dir: root, path: file.path }),
							})),
							{ label: texts.mergeView.files },
						)
					}
					size='sm'
					variant='ghost'
				>
					{`${texts.mergeView.files} (${waiting.length})`}
				</Button>
			)}
		</>
	);

	if (!shown)
		return (
			<EmptyState icon='check-circle' title={texts.mergeView.empty}>
				{status?.operation
					? texts.mergeView.continueHint
					: texts.mergeView.emptyHint}
			</EmptyState>
		);
	if (error) return <Alert tone='danger'>{error}</Alert>;
	if (!conflict) return <Spinner label={texts.loading} />;

	const isWhole =
		conflict.whole !== null ||
		conflict.ours.text === null ||
		conflict.theirs.text === null;

	return isWhole ? (
		<WholeConflict conflict={conflict} files={files} onResolve={resolve} />
	) : (
		<LineConflict
			conflict={conflict}
			files={files}
			key={`${conflict.path}|${conflict.currentId}`}
			onResolve={resolve}
			shown={shown}
		/>
	);
};
