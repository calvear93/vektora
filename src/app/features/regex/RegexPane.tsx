import {
	Alert,
	Button,
	Icon,
	SegmentedControl,
	Splitter,
	Tab,
	Tabs,
	TabsList,
	TabsPanel,
	toast,
	useDialogs,
} from '#libs/ui-core';
import { useAtom, useSetAtom, useStore } from 'jotai';
import { useEffect, useMemo, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { nameOf } from '../files/files.model.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import { documentsAtom } from '../viewers/documents.store.ts';
import syntax from '../viewers/syntax.module.css';
import { type Pane } from '../workspace/tabs.model.ts';
import { useRegexRun } from './regex-run.hook.ts';
import { COPY_FORMS, copyRegex } from './regex.copy.ts';
import { explainRegex } from './regex.explain.ts';
import {
	flagsFor,
	NEW_REGEX,
	REGEX_ENGINES,
	REGEX_FLAGS,
	REGEX_VIEWS,
	type RegexFlag,
	type RegexView,
	type RegexWork,
} from './regex.model.ts';
import { type Mark, paintMatches, paintRegex } from './regex.paint.ts';
import {
	parseRegex,
	partsOf,
	type RegexNode,
	type Span,
} from './regex.parse.ts';
import { MOST_MATCHES, type RegexMatch } from './regex.run.ts';
import { REGEX_SAMPLES } from './regex.samples.ts';
import { slowParts } from './regex.slow.ts';
import { editRegexAtom, savedRegexesAtom } from './regex.store.ts';
import { RegexField } from './RegexField.tsx';
import {
	CasesView,
	ExplainView,
	type Looked,
	MatchesView,
	NothingYet,
	ReplaceView,
	SplitView,
} from './RegexResults.tsx';
import { PaneClose } from '../workspace/pane-close/PaneClose.tsx';
import styles from './RegexPane.module.css';

const NONE: readonly RegexMatch[] = [];

/** Where a group is in the expression. */
const findGroup = (node: RegexNode, index: number): Span | undefined => {
	if (node.type === 'group' && node.index === index) return node;

	for (const part of partsOf(node)) {
		const found = findGroup(part, index);

		if (found) return found;
	}

	return undefined;
};

const looked = (span: Span | undefined): Mark[] =>
	span && span.to > span.from
		? [{ from: span.from, kind: 'looked', to: span.to }]
		: [];

export interface RegexPaneProps {
	pane: Pane;
}

/**
 * Where an expression is written and tried: each part in its colour, what it finds in a
 * text as it is typed, what it means in words, and texts it has to match or not. It is run
 * by the engine of JavaScript, or by the ICU that ObjectScript uses.
 *
 * @param props - regex pane props
 *
 * @returns regex pane
 */
export const RegexPane = ({ pane }: RegexPaneProps) => {
	const texts = useAppTexts().regex;
	const store = useStore();
	const dialogs = useDialogs();
	const edit = useSetAtom(editRegexAtom);
	const [saved, setSaved] = useAtom(savedRegexesAtom);
	const [version, setVersion] = useState<string | null>();
	const [look, setLook] = useState<Looked>();
	const [at, setAt] = useState<number>();
	const work = pane.regex ?? NEW_REGEX;
	const { engine, flags, pattern, text, view } = work;
	const run = useRegexRun(work);
	const change = (next: Partial<RegexWork>) =>
		edit({ change: next, paneId: pane.id });

	useEffect(() => {
		let isHere = true;

		void ipc()
			.regex.version()
			.catch(() => null)
			.then((found) => {
				if (isHere) setVersion(found);
			});

		return () => {
			isHere = false;
		};
	}, []);

	const parsed = useMemo(
		() => parseRegex(pattern, engine, flags),
		[engine, flags, pattern],
	);
	const slow = useMemo(
		() => (parsed.errors.length > 0 ? [] : slowParts(parsed.root)),
		[parsed],
	);
	const parts = useMemo(
		() => explainRegex(parsed.root, texts.parts),
		[parsed, texts],
	);
	const answer = run?.answer;
	// while it is wrong there is nothing to draw; what it was before is not of it
	const matches = answer?.kind === 'done' ? answer.matches : NONE;
	const isOfText = run?.text === text;
	const patternMarks = useMemo(
		() => [
			...paintRegex(parsed, (code) => texts.faults[code]),
			...slow.map(({ from, kind, to }) => ({
				from,
				kind: 'slow',
				title: texts.slow[kind],
				to,
			})),
			...looked(look?.pattern),
		],
		[look, parsed, slow, texts],
	);
	const textMarks = useMemo(
		() =>
			isOfText ? [...paintMatches(matches), ...looked(look?.text)] : [],
		[isOfText, look, matches],
	);

	// the engine is the one that says whether it is wrong; where, what was read of it
	const [fault] = parsed.errors;
	const isWrong = answer?.kind === 'error' && run?.pattern === pattern;
	const isWithIcu = engine === 'icu';

	const load = (next: Partial<RegexWork>) => {
		change(next);
		setLook(undefined);
	};
	const save = async () => {
		const name = await dialogs.prompt({
			label: texts.saveName,
			required: true,
			icon: 'save',
			title: texts.save,
		});

		if (!name) return;

		setSaved((now) => [
			{
				id: crypto.randomUUID(),
				name: name.trim(),
				work: {
					engine,
					flags,
					pattern,
					replacement: work.replacement,
					text,
				},
			},
			...now,
		]);
	};
	const libraryMenu = (): MenuItem[] => [
		...REGEX_SAMPLES.map(({ id, ...sample }) => ({
			id: `sample:${id}`,
			icon: MENU_ICONS.regex,
			label: texts.samples[id],
			onSelect: () => load(sample),
		})),
		{ type: 'separator' },
		{
			icon: MENU_ICONS.star,
			label: texts.mine,
			type: 'submenu',
			items: saved.map((one) => ({
				id: `mine:${one.id}`,
				icon: MENU_ICONS.regex,
				label: one.name,
				onSelect: () =>
					load({
						...one.work,
						flags: flagsFor(one.work.flags, one.work.engine),
					}),
			})),
		},
		{
			icon: MENU_ICONS.remove,
			label: texts.remove,
			type: 'submenu',
			items: saved.map((one) => ({
				id: `remove:${one.id}`,
				icon: MENU_ICONS.remove,
				label: one.name,
				onSelect: () => {
					setSaved((now) => now.filter(({ id }) => id !== one.id));
					toast(texts.removed(one.name), {
						tone: 'success',
						action: {
							label: texts.undo,
							onSelect: () => setSaved((now) => [one, ...now]),
						},
					});
				},
			})),
		},
		{
			id: 'save',
			disabled: !pattern,
			icon: MENU_ICONS.add,
			label: texts.save,
			onSelect: () => void save(),
		},
	];
	const copyMenu = (): MenuItem[] =>
		COPY_FORMS.map((form) => ({
			id: form,
			icon: MENU_ICONS.copy,
			label: texts.copy[form],
			onSelect: () =>
				void navigator.clipboard
					.writeText(copyRegex(work, form))
					.then(() => toast(texts.copied, { tone: 'success' })),
		}));
	const filesMenu = (): MenuItem[] => {
		const open = Object.entries(store.get(documentsAtom)).filter(
			([, { status }]) => status === 'ready',
		);

		return open.length === 0
			? [
					{
						id: 'none',
						disabled: true,
						icon: MENU_ICONS.newFile,
						label: texts.bringNone,
						onSelect: () => undefined,
					},
				]
			: open.map(([id, file]) => ({
					id,
					label: nameOf(file.path),
					leading: <FileIcon path={file.path} />,
					onSelect: () => load({ text: file.text }),
				}));
	};

	const results = (): React.ReactNode => {
		if (view === 'explain')
			return pattern ? (
				<ExplainView at={at} onLook={setLook} parts={parts} />
			) : (
				<NothingYet>{texts.empty}</NothingYet>
			);
		if (view === 'cases')
			return (
				<CasesView
					cases={work.cases}
					found={answer?.kind === 'done' ? answer.cases : undefined}
					onChange={(cases) => change({ cases })}
				/>
			);
		if (!pattern) return <NothingYet>{texts.empty}</NothingYet>;
		if (answer?.kind !== 'done') return null;
		if (text === '') return <NothingYet>{texts.noText}</NothingYet>;
		// what was found is of the text before: nothing is made of two of them
		const of = run!.text;

		if (view === 'replace')
			return (
				<ReplaceView
					groups={parsed.groups}
					matches={matches}
					names={parsed.names}
					onChange={(replacement) => change({ replacement })}
					text={of}
					work={work}
				/>
			);
		if (matches.length === 0)
			return <NothingYet>{texts.noMatches}</NothingYet>;
		if (view === 'split') return <SplitView matches={matches} text={of} />;

		return (
			<>
				{(answer.isCut || !flags.includes('g')) && (
					<p className={styles.told}>
						{answer.isCut ? texts.cut(MOST_MATCHES) : texts.first}
					</p>
				)}
				<MatchesView
					groupSpan={(index) => findGroup(parsed.root, index)}
					matches={matches}
					names={parsed.names}
					onLook={setLook}
					text={of}
				/>
			</>
		);
	};

	return (
		<div className={`${styles.pane} ${syntax.syntax}`}>
			<div className={styles.bar}>
				<SegmentedControl
					legend={texts.engine}
					onValueChange={(next) =>
						change({ engine: next, flags: flagsFor(flags, next) })
					}
					options={REGEX_ENGINES.map((one) => ({
						disabled: one === 'icu' && version === null,
						label: texts.engines[one],
						value: one,
					}))}
					size='sm'
					value={engine}
				/>
				<span className={styles.space} />
				<Button
					aria-haspopup='menu'
					icon='book-open'
					onClick={(event) =>
						showMenu(event.currentTarget, libraryMenu(), {
							label: texts.library,
						})
					}
					size='sm'
					variant='ghost'
				>
					{texts.library}
				</Button>
				<Button
					aria-haspopup='menu'
					disabled={!pattern}
					icon='copy'
					onClick={(event) =>
						showMenu(event.currentTarget, copyMenu(), {
							label: texts.copyAs,
						})
					}
					size='sm'
					variant='ghost'
				>
					{texts.copyAs}
				</Button>
				<PaneClose />
			</div>
			<div className={styles.head}>
				<div
					className={styles.expression}
					data-wrong={isWrong || undefined}
				>
					<span aria-hidden>/</span>
					<RegexField
						hint={texts.expressionHint}
						isFocused
						isShort
						label={texts.expression}
						marks={patternMarks}
						onChange={(next) => change({ pattern: next })}
						onOver={setAt}
						value={pattern}
					/>
					<span aria-hidden>/{flags}</span>
				</div>
				<div className={styles.flags}>
					{REGEX_FLAGS[engine].map((flag: RegexFlag) => (
						<button
							aria-pressed={flags.includes(flag)}
							key={flag}
							onClick={() =>
								change({
									flags: flagsFor(
										flags.includes(flag)
											? flags.replace(flag, '')
											: flags + flag,
										engine,
									),
								})
							}
							type='button'
						>
							<code>{flag}</code>
							{texts.flags[flag]}
						</button>
					))}
				</div>
				{(isWrong || fault) && (
					<p className={styles.fault} role='alert'>
						<Icon name='alert-triangle' size='sm' />
						{fault
							? texts.faults[fault.code]
							: answer?.kind === 'error' && answer.message}
						{fault && (
							<code>
								{pattern.slice(fault.from, fault.to) || '…'}
							</code>
						)}
					</p>
				)}
				{!fault && slow.length > 0 && (
					<p className={styles.slowly}>
						<Icon name='alert-triangle' size='sm' />
						<span>{texts.slow[slow[0].kind]}</span>
						<code>{pattern.slice(slow[0].from, slow[0].to)}</code>
					</p>
				)}
				{(isWithIcu || parsed.notes.size > 0) && !fault && (
					<ul className={styles.notes}>
						{isWithIcu && version && (
							<li>{texts.icuVersion(version)}</li>
						)}
						{[...parsed.notes].map((note) => (
							<li key={note}>{texts.notes[note]}</li>
						))}
					</ul>
				)}
				{version === null && (
					<p className={styles.told}>{texts.unavailable}</p>
				)}
			</div>
			<Splitter
				className={styles.split}
				defaultSize={42}
				min={12}
				orientation='vertical'
				storageKey='vektora.regex-split'
				end={
					<Tabs
						className={styles.views}
						onValueChange={(next) =>
							change({ view: next as RegexView })
						}
						value={view}
					>
						<TabsList label={texts.title}>
							{REGEX_VIEWS.map((one) => (
								<Tab
									count={
										one === 'matches' &&
										answer?.kind === 'done' &&
										matches.length > 0
											? matches.length
											: undefined
									}
									key={one}
									value={one}
								>
									{texts.views[one]}
								</Tab>
							))}
						</TabsList>
						<TabsPanel className={styles.view} value={view}>
							{answer?.kind === 'late' && (
								<Alert tone='danger'>{texts.tooLate}</Alert>
							)}
							{results()}
						</TabsPanel>
					</Tabs>
				}
				start={
					<div className={styles.text}>
						<div className={styles.textBar}>
							<span>{texts.text}</span>
							<span aria-live='polite' className={styles.told}>
								{answer?.kind === 'done' &&
									text !== '' &&
									texts.count(matches.length)}
							</span>
							<span className={styles.space} />
							<Button
								aria-haspopup='menu'
								icon='file-text'
								onClick={(event) =>
									showMenu(event.currentTarget, filesMenu(), {
										label: texts.bring,
									})
								}
								size='sm'
								variant='ghost'
							>
								{texts.bring}
							</Button>
						</div>
						<RegexField
							hint={texts.textHint}
							label={texts.text}
							marks={textMarks}
							onChange={(next) => change({ text: next })}
							value={text}
						/>
					</div>
				}
			/>
		</div>
	);
};
