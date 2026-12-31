import { errorWords } from '../../ipc/error-words.ts';
import {
	Alert,
	Badge,
	Button,
	Collapsible,
	Input,
	Select,
	SettingsGroup,
	SettingsRow,
	toast,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type ClaudeView, type RuleKind } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import {
	ACCESS_MODES,
	entryMode,
	hasRules,
	isBroad,
	isRule,
	RULE_KINDS,
	shownRules,
} from './access.model.ts';
import {
	accessAtom,
	changeAccessAtom,
	claudeFolderAtom,
	previewRulesAtom,
	type WrittenRules,
} from './claude.store.ts';
import styles from './Claude.module.css';
import { WriteRulesDialog } from './WriteRulesDialog.tsx';

const KIND_TONES = {
	allow: 'success',
	ask: 'warning',
	deny: 'danger',
} as const;

interface LineProps {
	/** Where it comes from: whose it is. */
	origin: string;
	/** What it says. */
	text: string;
	badge?: ReactNode;
	/** What takes it out, when it can be. */
	children?: ReactNode;
	/** Its file, when it has one. */
	file?: string;
	/** Whether it has no effect. */
	isBeaten?: boolean;
	/** What is said of it. */
	note?: ReactNode;
}

const Line = ({
	badge,
	children,
	file,
	isBeaten = false,
	note,
	origin,
	text,
}: LineProps) => (
	<li className={styles.line}>
		{badge}
		<div className={styles.what}>
			<code className={styles.rule} data-beaten={isBeaten}>
				{text}
			</code>
			<span className={styles.note}>
				{[origin, file].filter(Boolean).join(' · ')}
			</span>
			{note}
		</div>
		{children}
	</li>
);

/**
 * What Claude may do in the folder on show: its rules, the folders it may use, the mode
 * it starts in and the programs it runs by itself, each with its file. For a harness,
 * also what Vektora adds to them.
 *
 * @param props - access groups props
 * @param props.view - what Claude is set to
 *
 * @returns access groups
 */
export const AccessGroups = ({ view }: { view: ClaudeView }) => {
	const texts = useAppTexts().claude;
	const folder = useAtomValue(claudeFolderAtom);
	const access = useAtomValue(accessAtom);
	const change = useSetAtom(changeAccessAtom);
	const preview = useSetAtom(previewRulesAtom);
	const [kind, setKind] = useState<RuleKind>('ask');
	const [rule, setRule] = useState('');
	const [written, setWritten] = useState<WrittenRules | null>(null);
	const rules = shownRules(view.rules, access);
	const rulePages = usePages(rules);
	const folderPages = usePages([
		...access.folders.map((value) => ({ isOwn: true as const, value })),
		...view.folders.map((held) => ({ ...held, isOwn: false as const })),
	]);
	const hookPages = usePages(view.hooks);
	const sourcePages = usePages(view.sources);
	const text = rule.trim();
	const isWrong = text !== '' && !isRule(text);
	const [mode] = view.modes;
	const problems = view.sources.filter(({ problem }) => problem);
	const modeName = (value: string) =>
		texts.modes[value as keyof typeof texts.modes] ?? value;

	const add = () => {
		if (!isRule(text)) return;

		void change((held) => ({
			[kind]: [...new Set([...held[kind], text])],
		}));
		setRule('');
	};

	const pickFolder = async () => {
		try {
			const picked = await ipc().folderPick();

			if (picked)
				await change(({ folders }) => ({
					folders: [...new Set([...folders, picked])],
				}));
		} catch (error) {
			toast(errorWords(error), {
				tone: 'danger',
			});
		}
	};

	const show = async () => {
		const next = await preview();

		if (next) setWritten(next);
		else toast(texts.unreadable, { tone: 'danger' });
	};

	return (
		<>
			<SettingsGroup title={texts.rules}>
				<p className={styles.note}>{texts.rulesHint}</p>
				{view.isLocked && <Alert tone='info'>{texts.locked}</Alert>}
				{folder && !view.isTrusted && (
					<Alert tone='info'>{texts.untrusted}</Alert>
				)}
				{problems.map(({ path, problem }) => (
					<Alert key={path} tone='danger'>
						{texts.broken(path, problem)}
					</Alert>
				))}
				{rules.length === 0 && (
					<p className={styles.empty}>{texts.noRules}</p>
				)}
				<ul className={styles.list}>
					{rulePages.items.map((shown) => (
						<Line
							badge={
								<Badge tone={KIND_TONES[shown.kind]}>
									{texts.ruleKinds[shown.kind]}
								</Badge>
							}
							file={shown.file}
							isBeaten={shown.beatenBy !== null}
							key={`${shown.kind}:${shown.file}:${shown.rule}`}
							origin={texts.scopes[shown.scope]}
							text={shown.rule}
							note={
								<>
									{shown.beatenBy && (
										<span className={styles.note}>
											{texts.beatenBy[shown.beatenBy]}
										</span>
									)}
									{shown.isBroad && !shown.beatenBy && (
										<span className={styles.warning}>
											{texts.broad}
										</span>
									)}
								</>
							}
						>
							{shown.scope === 'vektora' && (
								<Button
									icon='trash'
									iconOnly
									onClick={() =>
										void change((held) => ({
											[shown.kind]: held[
												shown.kind
											].filter(
												(known) => known !== shown.rule,
											),
										}))
									}
									size='sm'
									variant='ghost'
								>
									{texts.removeOf(shown.rule)}
								</Button>
							)}
						</Line>
					))}
				</ul>
				<ListPager {...rulePages.paging} />
				{folder ? (
					<form
						className={styles.add}
						onSubmit={(event) => {
							event.preventDefault();
							add();
						}}
					>
						<Select
							aria-label={texts.ruleKind}
							onChange={(event) =>
								setKind(event.target.value as RuleKind)
							}
							options={RULE_KINDS.map((value) => ({
								label: texts.ruleKinds[value],
								value,
							}))}
							value={kind}
						/>
						<Input
							aria-invalid={isWrong}
							aria-label={texts.rule}
							className={styles.mono}
							onChange={(event) => setRule(event.target.value)}
							placeholder='Bash(npm run *)'
							spellCheck={false}
							value={rule}
						/>
						<Button
							disabled={text === '' || isWrong}
							icon='plus'
							type='submit'
							variant='outlined'
						>
							{texts.ruleAdd}
						</Button>
					</form>
				) : (
					<p className={styles.note}>{texts.rulesPlaceHint}</p>
				)}
				{isWrong && <p className={styles.note}>{texts.ruleWrong}</p>}
				{kind === 'allow' && isRule(text) && isBroad(text) && (
					<Alert tone='warning'>{texts.broadHint}</Alert>
				)}
			</SettingsGroup>

			<SettingsGroup title={texts.accessTitle}>
				<SettingsRow
					label={texts.mode}
					hint={
						mode
							? texts.modeFrom(
									modeName(mode.value),
									texts.scopes[mode.scope],
								)
							: texts.modeNone
					}
				>
					<Select
						disabled={!folder}
						onChange={(event) => {
							const next = event.target.value;

							void change(() => ({ mode: next }));
						}}
						options={[
							{ label: texts.modeClaude, value: '' },
							...ACCESS_MODES.map((value) => ({
								label: modeName(value),
								value,
							})),
						]}
						value={entryMode(access.mode) ?? ''}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.foldersHint} label={texts.folders}>
					<Button
						disabled={!folder}
						icon='folder'
						onClick={() => void pickFolder()}
						size='sm'
						variant='outlined'
					>
						{texts.folderAdd}
					</Button>
				</SettingsRow>
				{folderPages.items.length > 0 && (
					<ul className={styles.list}>
						{folderPages.items.map((held) =>
							held.isOwn ? (
								<Line
									key={held.value}
									origin={texts.scopes.vektora}
									text={held.value}
								>
									<Button
										icon='trash'
										iconOnly
										onClick={() =>
											void change(({ folders }) => ({
												folders: folders.filter(
													(known) =>
														known !== held.value,
												),
											}))
										}
										size='sm'
										variant='ghost'
									>
										{texts.removeOf(held.value)}
									</Button>
								</Line>
							) : (
								<Line
									file={held.file}
									key={`${held.file}:${held.value}`}
									origin={texts.scopes[held.scope]}
									text={held.value}
								/>
							),
						)}
					</ul>
				)}
				<ListPager {...folderPages.paging} />
			</SettingsGroup>

			{folder && hasRules(access) && (
				<Button
					icon='file-pen-line'
					onClick={() => void show()}
					variant='outlined'
				>
					{texts.write}
				</Button>
			)}

			{view.hooks.length > 0 && (
				<Collapsible
					summary={String(view.hooks.length)}
					title={texts.hooks}
				>
					<p className={styles.note}>{texts.hooksHint}</p>
					<ul className={styles.list}>
						{hookPages.items.map((hook, index) => (
							<Line
								badge={
									<Badge>
										{[hook.event, hook.matcher]
											.filter(Boolean)
											.join(' · ')}
									</Badge>
								}
								file={hook.file}
								key={`${hook.file}:${hookPages.before + index}`}
								origin={texts.scopes[hook.scope]}
								text={hook.command}
							/>
						))}
					</ul>
					<ListPager {...hookPages.paging} />
				</Collapsible>
			)}
			<Collapsible
				summary={String(view.sources.length)}
				title={texts.sources}
			>
				<p className={styles.note}>{texts.sourcesHint}</p>
				<ul className={styles.list}>
					{sourcePages.items.map(({ path, scope }) => (
						<Line
							key={path}
							origin={texts.scopes[scope]}
							text={path}
						/>
					))}
				</ul>
				<ListPager {...sourcePages.paging} />
			</Collapsible>
			{written && (
				<WriteRulesDialog
					onClose={() => setWritten(null)}
					written={written}
				/>
			)}
		</>
	);
};
