import { AccountPicker } from '../accounts/AccountPicker.tsx';
import { shownAccountAtom } from '../accounts/accounts.store.ts';
import { errorWords } from '../../../ipc/error-words.ts';
import {
	Alert,
	Button,
	Input,
	NumberInput,
	Select,
	SettingsGroup,
	SettingsRow,
	Spinner,
	Switch,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configOf } from '../../../store/config.store.ts';
import { CLAUDE } from '../../agents/agents.model.ts';
import { openDocumentAtom } from '../../workspace/workspace.store.ts';
import {
	claudeDraftsAtom,
	closeSettingsAtom,
} from '../../settings/settings-draft.store.ts';
import {
	type ClaudeOption,
	OPTION_GROUPS,
	type OptionGroup,
	optionName,
	withChange,
} from './claude-options.model.ts';
import styles from './ClaudeOptions.module.css';

/** The value of a choice that is left to Claude: a list has no empty one. */
const USUAL = '';

/** The control of an option, by what it takes. */
const Control = ({
	label,
	models,
	onChange,
	option: { key, takes },
	value,
}: {
	label: string;
	models: readonly string[];
	onChange: (value: unknown) => void;
	option: ClaudeOption;
	value: unknown;
}) => {
	const texts = useAppTexts().claudeOptions;
	const name = optionName(key);

	if (takes.kind === 'flag')
		return (
			<span className={styles.flag}>
				{typeof value === 'boolean' && (
					<Button
						onClick={() => onChange(null)}
						size='sm'
						title={texts.usual(takes.usual ? texts.on : texts.off)}
						variant='ghost'
					>
						{texts.reset}
					</Button>
				)}
				<Switch
					aria-label={label}
					checked={typeof value === 'boolean' ? value : takes.usual}
					onChange={(event) => onChange(event.target.checked)}
				/>
			</span>
		);
	if (takes.kind === 'number')
		return (
			<NumberInput
				max={takes.max}
				min={takes.min}
				onValueChange={(next) => onChange(next)}
				placeholder={String(takes.usual)}
				unit={texts.days}
				value={typeof value === 'number' ? value : null}
			/>
		);

	const said = typeof value === 'string' ? value : null;

	if (takes.kind === 'one' || key === 'model') {
		const names = (
			texts.values as Record<string, Record<string, string> | undefined>
		)[name];
		const known = takes.kind === 'one' ? takes.values : models;
		// one that was written by hand is one of the list, to be left as it is
		const values =
			said === null || known.includes(said) ? known : [...known, said];

		return (
			<Select
				onChange={(event) =>
					onChange(
						event.target.value === USUAL
							? null
							: event.target.value,
					)
				}
				options={[
					{ label: texts.asClaude, value: USUAL },
					...values.map((word) => ({
						label: names?.[word] ?? word,
						value: word,
					})),
				]}
				value={said ?? USUAL}
			/>
		);
	}

	return (
		<Input
			key={said}
			onBlur={(event) => {
				const text = event.target.value;

				if (text !== (said ?? ''))
					onChange(text || (key === 'language' ? null : text));
			}}
			defaultValue={said ?? ''}
			placeholder={said === '' ? texts.nothing : texts.asClaude}
			spellCheck={false}
		/>
	);
};

/**
 * The settings of Claude Code from the file of an account: what is changed waits
 * for the window of the settings to apply it, and only those keys are written.
 *
 * @param props - options props
 * @param props.accountId - the account; the main one when none is named
 *
 * @returns the settings of an account
 */
const OptionsOf = ({ accountId }: { accountId?: string }) => {
	const texts = useAppTexts().claudeOptions;
	const models =
		useAtomValue(configOf('providers'))?.providers.find(
			({ id }) => id === CLAUDE,
		)?.models ?? [];
	const openDocument = useSetAtom(openDocumentAtom);
	const closeSettings = useSetAtom(closeSettingsAtom);
	const id = accountId ?? '';
	const [{ [id]: draft }, setDrafts] = useAtom(claudeDraftsAtom);
	const [problem, setProblem] = useState('');
	const isRead = draft !== undefined;

	// what was read and changed is kept while the settings are open, whatever the
	// category on show
	useEffect(() => {
		if (isRead) return;

		let isHere = true;

		ipc()
			.claude.options(accountId)
			.then((read) => {
				if (!isHere) return;

				setProblem(read.problem);
				setDrafts((drafts) => ({
					...drafts,
					[id]: { changes: {}, read },
				}));
			})
			.catch((error: unknown) => {
				if (isHere) setProblem(errorWords(error));
			});

		return () => {
			isHere = false;
		};
	}, [accountId, id, isRead, setDrafts]);

	if (!draft) {
		return problem ? (
			<Alert tone='danger'>{problem}</Alert>
		) : (
			<Spinner label={texts.loading} size='sm' />
		);
	}

	const { changes, read } = draft;
	const openFile = async () => {
		if (await closeSettings()) openDocument({ path: read.path });
	};
	const wrong = problem || read.problem;

	if (wrong) {
		return (
			<Alert tone='danger'>
				{texts.unreadable(wrong)}
				<Button onClick={() => void openFile()} size='sm' variant='outlined'>
					{texts.openFile}
				</Button>
			</Alert>
		);
	}

	return (
		<>
			{(Object.keys(OPTION_GROUPS) as OptionGroup[]).map((group) => (
				<SettingsGroup key={group} title={texts.groups[group]}>
					{OPTION_GROUPS[group].map((option) => {
						const name = optionName(
							option.key,
						) as keyof typeof texts.names;

						return (
							<SettingsRow
								hint={texts.hints[name]}
								key={option.key}
								label={texts.names[name]}
							>
								<Control
									label={texts.names[name]}
									models={models}
									onChange={(value) =>
										setDrafts((drafts) => ({
											...drafts,
											[id]: {
												changes: withChange(
													changes,
													read.values,
													option.key,
													value,
												),
												read,
											},
										}))
									}
									option={option}
									value={
										option.key in changes
											? changes[option.key]
											: read.values[option.key]
									}
								/>
							</SettingsRow>
						);
					})}
				</SettingsGroup>
			))}
			<SettingsGroup title={texts.fileTitle}>
				<SettingsRow group hint={read.path} label={texts.file}>
					<Button
						icon='file-text'
						onClick={() => void openFile()}
						size='sm'
						variant='outlined'
					>
						{texts.openFile}
					</Button>
				</SettingsRow>
			</SettingsGroup>
		</>
	);
};

/**
 * The settings of Claude Code itself, of the account the person chooses.
 *
 * @returns the settings of Claude Code
 */
export const ClaudeOptionsSettings = () => {
	const account = useAtomValue(shownAccountAtom);

	return (
		<>
			<AccountPicker />
			<OptionsOf accountId={account || undefined} key={account} />
		</>
	);
};
