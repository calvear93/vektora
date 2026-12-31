import { errorWords } from '../../ipc/error-words.ts';
import {
	Badge,
	Button,
	Icon,
	Input,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
	toast,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { isSame } from '../../store/config-draft.model.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type ClaudeLook, type Harness } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import {
	draftOf,
	configOf,
	onSettledAtom,
	saveDraftAtom,
	updateDraftAtom,
} from '../../store/config.store.ts';
import {
	catalogLoadingAtom,
	orderedHarnessesAtom,
	providersAtom,
	loadHarnessesAtom,
	withPin,
	withPinsInOrder,
} from '../agents/agents.store.ts';
import { HarnessMark } from '../agents/HarnessMark.tsx';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import { useSortable } from '../sortable/sortable.hook.ts';
import { isTabColor } from '../workspace/tabs.model.ts';
import { colorProps } from '../workspace/tabs/tab-color.model.ts';
import { HarnessFolderDialog } from './HarnessFolderDialog.tsx';
import styles from './AgentsSettings.module.css';
import { tabConfigAtom } from '../tab-config/tab-config.store.ts';

/** What can be changed of how Claude looks, in the order it is offered. */
const LOOKS = [
	'clearGround',
	'hideTips',
	'hideFolder',
	'calm',
] as const satisfies ReadonlyArray<keyof ClaudeLook>;

/** Whose colours Claude is drawn with. */
type LookColors = 'app' | 'claude' | 'terminal';

const LOOK_COLORS = [
	'app',
	'terminal',
	'claude',
] as const satisfies readonly LookColors[];

/**
 * Whose colours the settings ask for: the sixteen of the terminal win over the theme
 * that follows the app.
 *
 * @param look - how Claude looks
 *
 * @returns whose colours
 */
export const lookColorsOf = (look?: ClaudeLook): LookColors =>
	look?.themeColors
		? 'terminal'
		: look?.followTheme === false
			? 'claude'
			: 'app';

interface HarnessRowProps {
	harness: Harness;
	/** What its place is changed with, when it has one of its own. */
	grip?: ReactNode;
	/** Whether it is listed under the folder that holds it. */
	isInside?: boolean;
	/** Takes its folder out of the settings, when it is one of them. */
	onRemove?: () => void;
}

/**
 * A harness that was found: what it is told by, its pin and its settings.
 *
 * @param props - harness row props
 *
 * @returns harness row
 */
const HarnessRow = ({
	grip,
	harness,
	isInside,
	onRemove,
}: HarnessRowProps) => {
	const { agents, agentSettings: texts } = useAppTexts();
	const isPinned =
		useAtomValue(draftOf('pinnedHarnesses'))?.pinnedHarnesses.includes(
			harness.id,
		) ?? false;
	const updateConfig = useSetAtom(updateDraftAtom);
	const configure = useSetAtom(tabConfigAtom);

	return (
		<div
			className={styles.root}
			data-harness={harness.id}
			data-inside={isInside || undefined}
		>
			{grip}
			<HarnessMark harness={harness} size={isInside ? 20 : 32} />
			<span className={styles.text}>
				<span className={styles.name}>
					{isTabColor(harness.color) && (
						<span
							className={styles.dot}
							{...colorProps(harness.color)}
						/>
					)}
					{harness.name}
				</span>
				{!isInside && (
					<span className={styles.path}>{harness.path}</span>
				)}
			</span>
			<Button
				aria-pressed={isPinned}
				className={styles.pin}
				icon='pin'
				iconOnly
				onClick={() => void updateConfig(withPin(harness.id))}
				size='sm'
				title={isPinned ? agents.unpin : agents.pin}
				variant='ghost'
			>
				{agents.pinOf(harness.name)}
			</Button>
			<Button
				icon='settings'
				iconOnly
				onClick={() => configure({ harnessId: harness.id })}
				size='sm'
				variant='ghost'
			>
				{agents.configureOf(harness.name)}
			</Button>
			{onRemove && (
				<Button
					icon='trash'
					iconOnly
					onClick={onRemove}
					size='sm'
					variant='ghost'
				>
					{texts.removeFolder(harness.path)}
				</Button>
			)}
		</div>
	);
};

/** The pinned harnesses, in the order the person gives them; nothing without any. */
const PinnedHarnesses = ({ harnesses }: { harnesses: readonly Harness[] }) => {
	const { agentSettings: texts, profiles } = useAppTexts();
	const updateConfig = useSetAtom(updateDraftAtom);
	const pins = useAtomValue(draftOf('pinnedHarnesses'))?.pinnedHarnesses ?? [];
	const sortable = useSortable(
		pins.filter((id) => harnesses.some((harness) => harness.id === id)),
		(ids) => void updateConfig(withPinsInOrder(ids)),
	);

	if (sortable.order.length === 0) return null;

	return (
		<SettingsGroup title={texts.pinned}>
			<p className={styles.hint}>{texts.pinnedHint}</p>
			<div className={styles.folders} {...sortable.column}>
				{sortable.order.map((id, index) => {
					const harness = harnesses.find((one) => one.id === id);

					return (
						harness && (
							<div
								className={styles.sorted}
								key={id}
								{...sortable.item(id)}
							>
								<HarnessRow
									grip={
										<Button
											className={styles.grip}
											icon='grip'
											iconOnly
											size='sm'
											variant='ghost'
											{...sortable.handle(id)}
										>
											{profiles.reorder(
												harness.name,
												index + 1,
												sortable.order.length,
											)}
										</Button>
									}
									harness={harness}
								/>
							</div>
						)
					);
				})}
			</div>
		</SettingsGroup>
	);
};

/** The harnesses of a folder, under it. */
const FolderHarnesses = ({ harnesses }: { harnesses: readonly Harness[] }) => {
	const { items, paging } = usePages(harnesses);

	return (
		<>
			{items.map((harness) => (
				<HarnessRow harness={harness} isInside key={harness.id} />
			))}
			{paging.pages > 1 && (
				<div className={styles.pager}>
					<ListPager {...paging} />
				</div>
			)}
		</>
	);
};

/**
 * The settings of harnesses: the folders they are looked for in, and what makes one.
 *
 * @returns the options of the category
 */
export const AgentsSettings = () => {
	const texts = useAppTexts().agentSettings;
	const config = useAtomValue(draftOf('harnessRoots', 'scaffoldPath'));
	const roots = config?.harnessRoots ?? [];
	const scaffoldPath = config?.scaffoldPath ?? '';
	const updateConfig = useSetAtom(updateDraftAtom);
	const onSettled = useSetAtom(onSettledAtom);
	const saveConfig = useSetAtom(saveDraftAtom);
	const loadHarnesses = useSetAtom(loadHarnessesAtom);
	const harnesses = useAtomValue(orderedHarnessesAtom) ?? [];
	const isLoading = useAtomValue(catalogLoadingAtom);
	// the folder in the form, by its place
	const [editing, setEditing] = useState<number | null>(null);

	// a folder from the dialog of the system; one it would not take is said
	const pick = async (take: (path: string) => Promise<unknown>) => {
		try {
			const path = await ipc().folderPick();

			if (path) await take(path);
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};

	const setRoots = async (harnessRoots: typeof roots) => {
		await updateConfig((current) => ({ ...current, harnessRoots }));
		await onSettled(loadHarnesses);
	};
	/** The folders the harnesses on show were looked for in: the ones applied. */
	const applied = useAtomValue(configOf('harnessRoots'))?.harnessRoots ?? [];

	const remove = (index: number) => void setRoots(roots.toSpliced(index, 1));

	return (
		<>
			<PinnedHarnesses harnesses={harnesses} />
			<SettingsGroup title={texts.roots}>
				<p className={styles.hint}>{texts.rootsHint}</p>
				<div className={styles.folders}>
					{roots.map((root, index) => {
						const found = harnesses.filter(
							(harness) => harness.root === root.path,
						);
						const isWaiting = !applied.some((one) =>
							isSame(one, root),
						);
						const alone = found.find(({ isRoot }) => isRoot);

						return (
							// a folder has nothing of its own to be told by but its place
							<div key={`${index}:${root.path}`}>
								{alone ? (
									<HarnessRow
										harness={alone}
										onRemove={() => remove(index)}
									/>
								) : (
									<div className={styles.root}>
										<Icon name='folder' />
										<span className={styles.text}>
											<span className={styles.path}>
												{root.path}
											</span>
											{found.length > 0 && (
												<span className={styles.count}>
													{texts.found(found.length)}
													{root.pattern &&
														` · ${root.pattern}`}
												</span>
											)}
											{found.length === 0 && isWaiting && (
												<span className={styles.count}>
													{texts.waitsToLook}
												</span>
											)}
											{found.length === 0 &&
												!isWaiting &&
												!isLoading && (
													<span
														className={
															styles.nothing
														}
													>
														<Icon
															name='alert-triangle'
															size='sm'
														/>
														{texts.nothingFound}
													</span>
												)}
										</span>
										<Button
											icon='settings'
											iconOnly
											onClick={() => setEditing(index)}
											size='sm'
											variant='ghost'
										>
											{texts.configureFolder(root.path)}
										</Button>
										<Button
											icon='trash'
											iconOnly
											onClick={() => remove(index)}
											size='sm'
											variant='ghost'
										>
											{texts.removeFolder(root.path)}
										</Button>
									</div>
								)}
								{!alone && (
									<FolderHarnesses harnesses={found} />
								)}
							</div>
						);
					})}
				</div>
				<form
					className={styles.add}
					onSubmit={(event) => {
						event.preventDefault();

						const form = event.currentTarget;
						const data = new FormData(form);
						const path = String(data.get('path') ?? '').trim();

						if (!path) return;

						void setRoots([...roots, { path, pattern: '' }]);
						form.reset();
					}}
				>
					<Input
						aria-label={texts.newFolder}
						name='path'
						placeholder={texts.folderPlaceholder}
						spellCheck={false}
					/>
					<Button icon='plus' type='submit' variant='outlined'>
						{texts.addFolder}
					</Button>
					<Button
						icon='folder'
						onClick={() =>
							void pick((path) =>
								roots.some((root) => root.path === path)
									? Promise.resolve()
									: setRoots([
											...roots,
											{ path, pattern: '' },
										]),
							)
						}
						variant='outlined'
					>
						{texts.browse}
					</Button>
				</form>
			</SettingsGroup>

			<HarnessFolderDialog
				onClose={() => setEditing(null)}
				onPick={pick}
				onSave={async (root) => {
					if (editing === null) return;

					// not saved, the dialog stays open with the reason
					await saveConfig((current) => ({
						...current,
						harnessRoots: roots.with(editing, root),
					}));
					await onSettled(loadHarnesses);
				}}
				root={editing === null ? undefined : roots[editing]}
			/>

			<SettingsGroup title={texts.creation}>
				<SettingsRow hint={texts.scaffoldHint} label={texts.scaffold}>
					<Input
						aria-label={texts.scaffold}
						defaultValue={scaffoldPath}
						key={scaffoldPath}
						onBlur={(event) => {
							const path = event.target.value.trim();

							if (path !== scaffoldPath)
								void updateConfig((current) => ({
									...current,
									scaffoldPath: path,
								}));
						}}
						placeholder={texts.scaffoldPlaceholder}
						spellCheck={false}
					/>
					<Button
						icon='folder'
						iconOnly
						onClick={() =>
							void pick((path) =>
								updateConfig((current) => ({
									...current,
									scaffoldPath: path,
								})),
							)
						}
						variant='ghost'
					>
						{texts.browse}
					</Button>
				</SettingsRow>
			</SettingsGroup>
		</>
	);
};

/**
 * The AI tools found on this machine. Each keeps its own login: the app only runs it.
 *
 * @returns the tools
 */
export const ProvidersSettings = () => {
	const texts = useAppTexts().agentSettings;
	const providers = useAtomValue(providersAtom) ?? [];

	return (
		<SettingsGroup title={texts.providers}>
			<p className={styles.hint}>{texts.providersHint}</p>
			{providers.map((provider) => (
				<SettingsRow
					hint={
						provider.installed ? (
							<code className={styles.path}>{provider.path}</code>
						) : (
							<span className={styles.path}>
								{provider.installHint}
							</span>
						)
					}
					key={provider.id}
					label={provider.label}
				>
					{provider.installed ? (
						<Badge tone='success'>
							{provider.version || texts.installed}
						</Badge>
					) : (
						<Badge tone='neutral'>{texts.notInstalled}</Badge>
					)}
				</SettingsRow>
			))}
		</SettingsGroup>
	);
};

/**
 * How Claude looks in the terminals of the app.
 *
 * @returns the settings of the look of Claude
 */
export const ClaudeLookSettings = () => {
	const texts = useAppTexts().agentSettings;
	const config = useAtomValue(draftOf('agents'));
	const updateConfig = useSetAtom(updateDraftAtom);

	return (
		<SettingsGroup title={texts.claudeLook}>
			<p className={styles.hint}>{texts.claudeLookHint}</p>
			<SettingsRow hint={texts.lookColorsHint} label={texts.lookColors}>
				<Select
					onChange={(event) =>
						void updateConfig((current) => ({
							...current,
							agents: {
								...current.agents,
								look: {
									...current.agents.look,
									followTheme: event.target.value === 'app',
									themeColors:
										event.target.value === 'terminal',
								},
							},
						}))
					}
					options={LOOK_COLORS.map((value) => ({
						label: texts.lookColorsOf[value],
						value,
					}))}
					value={lookColorsOf(config?.agents.look)}
				/>
			</SettingsRow>
			{LOOKS.map((name) => (
				<SettingsRow
					hint={texts.lookHints[name]}
					key={name}
					label={texts.looks[name]}
				>
					<Switch
						checked={config?.agents.look[name] ?? false}
						onChange={(event) =>
							void updateConfig((current) => ({
								...current,
								agents: {
									...current.agents,
									look: {
										...current.agents.look,
										[name]: event.target.checked,
									},
								},
							}))
						}
					/>
				</SettingsRow>
			))}
		</SettingsGroup>
	);
};
