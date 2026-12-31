import {
	Button,
	Dialog,
	Field,
	Icon,
	type IconName,
	Input,
	Select,
	SettingsGroup,
	SettingsRow,
	Tab,
	Tabs,
	TabsList,
	TabsPanel,
	Textarea,
	toast,
} from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { type ReactNode } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { AgentAvatar } from '../agents/avatar/AgentAvatar.tsx';
import { figureFor } from '../agents/avatar/avatar.model.ts';
import { activeProviderAtom } from '../agents/agents.store.ts';
import { liveControls } from '../agents/bar/agent-bar.model.ts';
import { ACCESS_MODES } from '../claude/access.model.ts';
import { accountsAtom } from '../claude/accounts/accounts.store.ts';
import { LookMark } from '../look/LookMark.tsx';
import { ColorField, MarkField } from '../settings/LookFields.tsx';
import { ShortcutsField } from '../settings/ShortcutsField.tsx';
import { folderName, isTabColor } from '../workspace/tabs.model.ts';
import { colorProps } from '../workspace/tabs/tab-color.model.ts';
import { shellsAtom } from '../workspace/workspace.store.ts';
import {
	hasLater,
	type TabValue,
} from './tab-config.model.ts';
import { type TabSubject, useTabSubject, useTabValues } from './tab-config.hook.ts';
import {
	tabConfigAtom,
	type TabConfigPart,
	type TabConfigTarget,
} from './tab-config.store.ts';
import styles from './TabConfigDialog.module.css';

const PART_ICONS: Record<TabConfigPart, IconName> = {
	claude: 'bot',
	look: 'palette',
	open: 'terminal',
	shortcuts: 'keyboard',
};

const nameOf = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

interface WindowProps {
	subject: TabSubject;
	target: TabConfigTarget;
	onClose: () => void;
}

const ConfigWindow = ({ onClose, subject, target }: WindowProps) => {
	const app = useAppTexts();
	const { agentBar, agents: agentTexts, harnessDialog, tabConfig: texts } = app;
	const { harness, path, tab } = subject;
	const config = useAtomValue(configOf('agents', 'providers'));
	const provider = useAtomValue(activeProviderAtom);
	const accounts = useAtomValue(accountsAtom);
	const shells = useAtomValue(shellsAtom);
	const {
		change,
		changes,
		keepAll,
		keepsItself,
		kept,
		reset,
		turn,
		undo,
		values,
	} = useTabValues(subject);
	const profile = config?.providers.find(({ id }) => id === provider?.id);
	const controls = liveControls(profile);
	const usual = config?.agents.startWith[provider?.id ?? ''];
	const isChanged = Object.keys(changes).length > 0;
	const parts: TabConfigPart[] = [
		...(controls ? (['claude'] as const) : []),
		'look',
		harness ? 'shortcuts' : 'open',
	];
	const name = values.name || folderName(path);

	/** Where a value comes from, and the way back to it when it is only of this tab. */
	const origin = (
		names: readonly TabValue[],
		said: string,
		isKept: boolean,
	): ReactNode =>
		names.some((one) => one in changes) ? (
			<span className={styles.own}>
				{tab ? texts.onlyHere : texts.notKept}
				<button onClick={() => undo(names)} type='button'>
					{texts.backTo(said)}
				</button>
			</span>
		) : isKept ? (
			texts.kept(harness !== undefined)
		) : undefined;

	/** One that is chosen from a list; the first one says nothing. */
	const choice = (
		id: 'account' | 'effort' | 'mode' | 'model' | 'shell',
		label: string,
		none: string,
		options: ReadonlyArray<{ label: string; value: string }>,
		noneHint?: string,
	) => {
		const all = [{ label: none, value: '' }, ...options];
		const said = (value: string) =>
			all.find((one) => one.value === value)?.label ?? value;

		return (
			<SettingsRow
				hint={
					origin([id], said(kept[id]), kept[id] !== '') ?? noneHint
				}
				label={label}
			>
				<Select
					onChange={(event) => change({ [id]: event.target.value })}
					options={
						// one that is not there any more is still said
						all.some(({ value }) => value === values[id])
							? all
							: [...all, { label: values[id], value: values[id] }]
					}
					value={values[id]}
				/>
			</SettingsRow>
		);
	};
	/** A text: it is shown as it is written, and kept once it is. */
	const text = (id: 'description' | 'name') => ({
		onBlur: () => {
			if (keepsItself && id in changes) change({ [id]: values[id] });
		},
		onChange: (event: { currentTarget: { value: string } }) =>
			change({ [id]: event.currentTarget.value }, true),
		value: values[id],
	});
	const asClaude = texts.asClaude;
	const usualOf = (value: string | undefined, said?: string) =>
		value ? texts.usual(said ?? nameOf(value)) : asClaude;
	const close = () => {
		// what was being written is kept too
		if (keepsItself && isChanged) void keepAll();
		onClose();
	};

	/** What becomes of a change, told beside the buttons. */
	const scope = (() => {
		if (keepsItself) return texts.keepsItself(harness !== undefined);
		if (!isChanged) return texts.nothing(harness !== undefined);
		if (!tab) return texts.pending;

		return hasLater(changes) ? texts.hereAndLater : texts.here;
	})();

	return (
		<Dialog
			className={styles.window}
			footer={
				<>
					<p className={styles.scope} role='status'>
						{scope}
					</p>
					{!keepsItself && (
						<>
							<Button
								disabled={!isChanged}
								onClick={() => undo()}
								variant='ghost'
							>
								{texts.undo}
							</Button>
							<Button
								disabled={!isChanged}
								onClick={() =>
									void keepAll().then(() =>
										toast(texts.done(name), {
											tone: 'success',
										}),
									)
								}
							>
								{texts.setDefault}
							</Button>
						</>
					)}
				</>
			}
			onOpenChange={(isOpen) => {
				if (!isOpen) close();
			}}
			open
			title={
				<span className={styles.head}>
					<span
						className={styles.mark}
						{...colorProps(
							isTabColor(values.color) ? values.color : undefined,
						)}
					>
						{values.mark === 'icon' && (values.icon || !harness) ? (
							<LookMark icon={values.icon || 'folder'} />
						) : (
							<AgentAvatar
								figure={figureFor(values.avatar, name)}
								mood='idle'
								size={32}
							/>
						)}
					</span>
					<span className={styles.named}>
						<span>{texts.title(name)}</span>
						<code title={path}>{path}</code>
					</span>
				</span>
			}
		>
			<Tabs
				className={styles.parts}
				defaultValue={
					parts.find((part) => part === target.part) ?? parts[0]
				}
				orientation='vertical'
			>
				<TabsList className={styles.nav} label={texts.parts}>
					{parts.map((part) => (
						<Tab className={styles.part} key={part} value={part}>
							<Icon name={PART_ICONS[part]} size='sm' />
							{texts.partOf[part]}
						</Tab>
					))}
				</TabsList>
				{controls && (
					<TabsPanel className={styles.panel} value='claude'>
						<SettingsGroup>
							{controls.hasModel &&
								choice(
									'model',
									agentBar.model,
									usualOf(usual?.model),
									controls.models.map((value) => ({
										label: nameOf(value),
										value,
									})),
								)}
							{controls.hasEffort &&
								choice(
									'effort',
									agentBar.effort,
									usualOf(
										usual?.effort,
										agentBar.efforts[usual?.effort ?? ''],
									),
									controls.efforts.map((value) => ({
										label: agentBar.efforts[value] ?? value,
										value,
									})),
								)}
							{controls.hasMode &&
								choice(
									'mode',
									agentTexts.entryMode,
									agentTexts.modeOfClaude,
									ACCESS_MODES.map((value) => ({
										label: agentBar.modes[value] ?? value,
										value,
									})),
								)}
							{accounts.length > 0 &&
								choice(
									'account',
									app.accounts.account,
									app.accounts.main,
									accounts.map(({ id, label }) => ({
										label,
										value: id,
									})),
									texts.nextOnes,
								)}
						</SettingsGroup>
						<p className={styles.note}>
							{subject.sessionId ? texts.claudeOpen : texts.claudeNext}
						</p>
					</TabsPanel>
				)}
				<TabsPanel className={styles.panel} value='look'>
					<div className={styles.fields} key={turn}>
						<Field
							hint={
								origin(
									['name'],
									kept.name || folderName(path),
									false,
								) ??
								(harness ? harnessDialog.emptyHint : undefined)
							}
							label={harnessDialog.name}
							optional
						>
							<Input
								placeholder={folderName(path)}
								{...text('name')}
							/>
						</Field>
						<div className={styles.pair}>
							<MarkField
								automatic={figureFor('', name)}
								hint={origin(
									['avatar', 'icon', 'mark'],
									texts.its,
									false,
								)}
								label={harnessDialog.icon}
								onChange={(mark) => change(mark)}
								plain={
									harness
										? undefined
										: {
												label: app.tabs.automaticIcon,
												mark: <LookMark icon='terminal' />,
											}
								}
								value={values}
							/>
							<ColorField
								hint={
									origin(['color'], texts.its, false) ??
									(harness
										? harnessDialog.colorHint
										: undefined)
								}
								label={harnessDialog.color}
								onChange={(color) => change({ color })}
								value={values.color}
							/>
						</div>
						{harness && (
							<>
								<Field label={harnessDialog.description} optional>
									<Textarea
										rows={3}
										{...text('description')}
									/>
								</Field>
								<Button
									className={styles.reset}
									icon='refresh'
									onClick={() => void reset()}
									size='sm'
									variant='outlined'
								>
									{harnessDialog.reset}
								</Button>
							</>
						)}
					</div>
				</TabsPanel>
				{harness ? (
					<TabsPanel className={styles.panel} value='shortcuts'>
						<ShortcutsField
							key={turn}
							onChange={(shortcuts) =>
								change({ shortcuts }, true)
							}
							value={values.shortcuts}
						/>
					</TabsPanel>
				) : (
					<TabsPanel className={styles.panel} value='open'>
						<SettingsGroup>
							{choice(
								'shell',
								texts.shell,
								texts.usualShell,
								shells.map(({ id, label }) => ({
									label,
									value: id,
								})),
								texts.shellHint,
							)}
						</SettingsGroup>
					</TabsPanel>
				)}
			</Tabs>
		</Dialog>
	);
};

/**
 * The settings of a route or of an agent, the same window for both: what Claude runs
 * with there, how its tabs look, and what is opened in it. What is changed is of the tab
 * at once; it is what the next ones start with when the person says so, or by itself.
 *
 * @returns the window; nothing while nobody asked for it
 */
export const TabConfigDialog = () => {
	const [target, setTarget] = useAtom(tabConfigAtom);
	const subject = useTabSubject(target);

	return target && subject ? (
		<ConfigWindow
			key={`${target.tabId}|${target.harnessId}|${subject.path}`}
			onClose={() => setTarget(null)}
			subject={subject}
			target={target}
		/>
	) : null;
};
