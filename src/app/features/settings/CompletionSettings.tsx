import {
	Button,
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
	toast,
	useDialogs,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { type CompletionConfig } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import {
	type OwnPrograms,
	readOwnPrograms,
} from '../terminal/complete/catalog.ts';
import {
	isModuleOn,
	type ModuleId,
	MODULES,
} from '../terminal/complete/modules.model.ts';
import { ShortcutRow } from './ShortcutRow.tsx';

type Accept = 'both' | 'right' | 'tab';

const acceptOf = ({ acceptRight, acceptTab }: CompletionConfig): Accept =>
	acceptRight && acceptTab ? 'both' : acceptRight ? 'right' : 'tab';

/** How what is suggested is seen and taken. */
const LookSettings = ({
	completion,
	give,
}: {
	completion: CompletionConfig;
	give: (change: Partial<CompletionConfig>) => void;
}) => {
	const texts = useAppTexts().completion;
	const isNeither = !completion.list && !completion.ghost;

	return (
		<SettingsGroup>
			<SettingsRow
				hint={isNeither ? texts.neither : texts.listHint}
				label={texts.list}
			>
				<Switch
					checked={completion.list}
					onChange={({ target }) => give({ list: target.checked })}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.ghostHint} label={texts.ghost}>
				<Switch
					checked={completion.ghost}
					onChange={({ target }) => give({ ghost: target.checked })}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.whenHint} label={texts.when}>
				<SegmentedControl
					aria-label={texts.when}
					onValueChange={(when) =>
						give({ whileTyping: when === 'typing' })
					}
					options={(['typing', 'key'] as const).map((value) => ({
						label: texts.whens[value],
						value,
					}))}
					size='sm'
					value={completion.whileTyping ? 'typing' : 'key'}
				/>
			</SettingsRow>
			<ShortcutRow
				action='complete'
				hint={texts.openKeyHint}
				label={texts.openKey}
			/>
			<SettingsRow hint={texts.acceptKeyHint} label={texts.acceptKey}>
				<SegmentedControl
					aria-label={texts.acceptKey}
					onValueChange={(accept) =>
						give({
							acceptRight: accept !== 'tab',
							acceptTab: accept !== 'right',
						})
					}
					options={(['tab', 'right', 'both'] as const).map(
						(value) => ({ label: texts.accepts[value], value }),
					)}
					size='sm'
					value={acceptOf(completion)}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/** What is kept of what was run in each folder, with the way to forget it. */
const PastSettings = ({
	completion,
	give,
}: {
	completion: CompletionConfig;
	give: (change: Partial<CompletionConfig>) => void;
}) => {
	const texts = useAppTexts().completion;
	const dialogs = useDialogs();
	const [count, setCount] = useState(0);

	useEffect(() => {
		void ipc()
			.completeKept()
			.then(setCount, () => undefined);
	}, []);

	const forget = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.forget,
			icon: 'trash',
			message: texts.forgetMessage,
			title: texts.forgetTitle,
			tone: 'danger',
		});

		if (!isSure) return;

		try {
			await ipc().completeForget();
			setCount(0);
			toast(texts.forgotten, { tone: 'success' });
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};

	return (
		<SettingsGroup>
			<SettingsRow
				hint={texts.rememberHint(count)}
				label={texts.remember}
			>
				<Switch
					checked={completion.remember}
					onChange={({ target }) => give({ remember: target.checked })}
				/>
			</SettingsRow>
			<SettingsRow label={texts.forget}>
				<Button
					disabled={count === 0}
					icon='trash'
					onClick={() => void forget()}
					size='sm'
					variant='outlined'
				>
					{texts.forget}
				</Button>
			</SettingsRow>
		</SettingsGroup>
	);
};

/** What each module completes, and whether it is on. */
const ModulesSettings = ({
	completion,
	give,
}: {
	completion: CompletionConfig;
	give: (change: Partial<CompletionConfig>) => void;
}) => {
	const texts = useAppTexts().completion;
	const [installed, setInstalled] = useState<readonly string[]>();
	const [own, setOwn] = useState<OwnPrograms>();

	useEffect(() => {
		void ipc()
			.completeInstalled(MODULES.flatMap(({ programs }) => programs))
			.then(setInstalled, () => undefined);
		void readOwnPrograms(true).then(setOwn);
	}, []);

	const isHere = (programs: readonly string[]) =>
		programs.filter((name) => installed?.includes(name));
	const turn = (ids: readonly ModuleId[], isOn: boolean) =>
		give({
			modules: {
				...completion.modules,
				...Object.fromEntries(ids.map((id) => [id, isOn])),
			},
		});
	const statusOf = (id: ModuleId, programs: readonly string[]) => {
		if (id === 'own')
			return [
				own && own.specs.size > 0
					? texts.ownFound([...own.specs.keys()].join(', '))
					: '',
				own && own.broken.length > 0
					? texts.ownBroken(own.broken.join(', '))
					: '',
			]
				.filter(Boolean)
				.join('. ');
		if (!installed || programs.length === 0) return '';

		const names = isHere(programs);

		return names.length > 0
			? texts.installed(names.join(', '))
			: texts.notInstalled;
	};

	return (
		<SettingsGroup
			title={texts.modules(
				MODULES.filter(({ id }) => isModuleOn(completion, id)).length,
				MODULES.length,
			)}
		>
			<SettingsRow
				hint={texts.turnOnInstalledHint}
				label={texts.turnOnInstalled}
			>
				<Button
					disabled={!installed}
					onClick={() =>
						turn(
							MODULES.filter(
								(module) =>
									!['cloud', 'docker'].includes(module.id) &&
									isHere(module.programs).length > 0,
							).map(({ id }) => id),
							true,
						)
					}
					size='sm'
					variant='outlined'
				>
					{texts.turnOnInstalled}
				</Button>
			</SettingsRow>
			{MODULES.map(({ id, programs }) => {
				const status = statusOf(id, programs);

				return (
					<SettingsRow
						hint={
							<>
								{texts.moduleHints[id]}
								{status && (
									<>
										<br />
										{status}
									</>
								)}
							</>
						}
						key={id}
						label={texts.moduleNames[id]}
					>
						<Switch
							checked={isModuleOn(completion, id)}
							onChange={({ target }) => turn([id], target.checked)}
						/>
					</SettingsRow>
				);
			})}
			<SettingsRow label={texts.ownFolder}>
				<Button
					icon='folder'
					onClick={() =>
						void ipc()
							.completeOwnFolder()
							.then((path) => ipc().files.reveal(path))
							.catch((error: unknown) =>
								toast(errorWords(error), { tone: 'danger' }),
							)
					}
					size='sm'
					variant='outlined'
				>
					{texts.ownFolder}
				</Button>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * What a terminal suggests while a line is written: whether it does, how it is seen, the
 * keys it takes and what is completed.
 *
 * @returns the settings of the completions
 */
export const CompletionSettings = () => {
	const texts = useAppTexts().completion;
	const terminal = useAtomValue(draftOf('terminal'))?.terminal;
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!terminal) return null;

	const { completion, shellIntegration } = terminal;
	const give = (change: Partial<CompletionConfig>) =>
		void updateConfig((current) => ({
			...current,
			terminal: {
				...current.terminal,
				completion: { ...current.terminal.completion, ...change },
			},
		}));

	return (
		<>
			<SettingsGroup title={texts.pathsGroup}>
				<SettingsRow
					hint={shellIntegration ? texts.pathsHint : texts.needsIntegration}
					label={texts.paths}
				>
					<Switch
						checked={completion.paths}
						onChange={({ target }) => give({ paths: target.checked })}
					/>
				</SettingsRow>
			</SettingsGroup>
			<SettingsGroup title={texts.group}>
				<SettingsRow
					hint={
						shellIntegration
							? texts.enabledHint
							: texts.needsIntegration
					}
					label={texts.enabled}
				>
					<Switch
						checked={completion.enabled}
						disabled={!shellIntegration && !completion.enabled}
						onChange={({ target }) =>
							give({ enabled: target.checked })
						}
					/>
				</SettingsRow>
			</SettingsGroup>
			{completion.enabled && (
				<>
					<LookSettings completion={completion} give={give} />
					<PastSettings completion={completion} give={give} />
					<ModulesSettings completion={completion} give={give} />
				</>
			)}
		</>
	);
};
