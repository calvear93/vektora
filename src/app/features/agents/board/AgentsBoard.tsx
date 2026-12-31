import { errorWords } from '../../../ipc/error-words.ts';
import {
	Badge,
	Board,
	Button,
	EmptyState,
	Icon,
	Input,
	SegmentedControl,
	Spinner,
	toast,
	Tooltip,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { type KeyboardEvent, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Harness } from '../../../ipc/ipc.model.ts';
import { BoardGroup, BoardItem, chooseByKey } from '../../board/BoardList.tsx';
import { boardAtom } from '../../board/boards.store.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { settingsOpenAtom } from '../../settings/settings-draft.store.ts';
import { settingsSectionAtom } from '../../shortcuts/actions.hook.ts';
import { folderName } from '../../workspace/tabs.model.ts';
import {
	activeProviderAtom,
	addHarnessFolderAtom,
	agentPanesAtom,
	catalogLoadingAtom,
	loadCatalogAtom,
	orderedHarnessesAtom,
	shownPinsAtom,
	startAgentAtom,
} from '../agents.store.ts';
import { useHarnessMenu } from '../harness-menu.hook.tsx';
import { rootsOf, runningOf } from '../harness-list.model.ts';
import { HarnessMark } from '../HarnessMark.tsx';
import { NewAgentDialog } from '../NewAgentDialog.tsx';
import { searchHarnesses } from '../agents.model.ts';
import { boardHarnessAtom } from './agents-board.store.ts';
import { HarnessGrid } from '../open/HarnessGrid.tsx';
import { agentsViewAtom, openAgentsAtom } from '../open/open-agents.store.ts';
import { HarnessDetail } from './HarnessDetail.tsx';

/** The harnesses under a name: the pinned ones, or those of a folder. */
interface Shelf {
	id: string;
	harnesses: Harness[];
	label?: string;
}

/**
 * The harnesses in the shelves they are listed in: the pinned ones first, then each
 * folder they come from, when there are several.
 *
 * @param found - the ones to list
 * @param pins - the ids of the pinned ones, in order
 * @param pinned - the name of their shelf
 *
 * @returns the shelves, none empty
 */
const shelvesOf = (
	found: readonly Harness[],
	pins: readonly string[],
	pinned: string,
): Shelf[] => {
	const rest = found.filter(({ id }) => !pins.includes(id));
	const roots = rootsOf(rest);

	return [
		{
			id: 'pinned',
			harnesses: pins.flatMap((id) =>
				found.filter((harness) => harness.id === id),
			),
			label: pinned,
		},
		...(roots.length > 1
			? [
					...roots.map((root) => ({
						id: root,
						harnesses: rest.filter(
							(one) => !one.isRoot && one.root === root,
						),
						label: folderName(root),
					})),
					{
						id: 'own',
						harnesses: rest.filter(
							({ isRoot, root }) => isRoot || !root,
						),
					},
				]
			: [{ id: 'rest', harnesses: rest }]),
	].filter(({ harnesses }) => harnesses.length > 0);
};

/**
 * The window of the agents: every harness, found by its name or by what it does, and all
 * there is of the chosen one: what to ask it, its commands, the agents that are open and
 * how it is shown. Or a card for each harness, with its agents in it.
 *
 * @returns agents board
 */
export const AgentsBoard = () => {
	const texts = useAppTexts().agents;
	const [board, setBoard] = useAtom(boardAtom);
	const [chosenId, setChosenId] = useAtom(boardHarnessAtom);
	const harnesses = useAtomValue(orderedHarnessesAtom);
	const pins = useAtomValue(shownPinsAtom);
	const running = runningOf(useAtomValue(agentPanesAtom));
	const provider = useAtomValue(activeProviderAtom);
	const agents = useAtomValue(openAgentsAtom);
	const [view, setView] = useAtom(agentsViewAtom);
	const isByHarness = view === 'harness';
	const isLoading = useAtomValue(catalogLoadingAtom);
	const loadCatalog = useSetAtom(loadCatalogAtom);
	const addFolder = useSetAtom(addHarnessFolderAtom);
	const startAgent = useSetAtom(startAgentAtom);
	const setSettingsOpen = useSetAtom(settingsOpenAtom);
	const setSettingsSection = useSetAtom(settingsSectionAtom);
	const [search, setSearch] = useState('');
	const [isCreating, setCreating] = useState(false);
	const close = () => setBoard(null);
	const menu = useHarnessMenu(close);
	const shelves = shelvesOf(
		searchHarnesses(harnesses ?? [], search),
		pins,
		texts.filterPinned,
	);
	const listed = shelves.flatMap((shelf) => shelf.harnesses);
	const at = Math.max(
		listed.findIndex(({ id }) => id === chosenId),
		0,
	);
	const chosen = listed.at(at);

	if (board !== 'agents') return null;

	const start = (harness: Harness) => {
		close();
		void startAgent({ harness });
	};
	const handleKey = (event: KeyboardEvent) => {
		if (
			event.key === 'Enter' &&
			chosen &&
			event.target === event.currentTarget
		) {
			event.preventDefault();

			return start(chosen);
		}

		chooseByKey(event, listed.length, at, (index) =>
			setChosenId(listed[index]!.id),
		);
	};

	return (
		<>
			<Board
				icon='bot'
				onOpenChange={close}
				open
				side={
					isByHarness ? undefined : (
						<div
							onKeyDown={(event) =>
								chooseByKey(event, listed.length, at, (index) =>
									setChosenId(listed[index]!.id),
								)
							}
							role='presentation'
						>
							{shelves.map((shelf) => (
								<BoardGroup key={shelf.id} label={shelf.label}>
									{shelf.harnesses.map((harness) => (
										<BoardItem
											detail={harness.description}
											isChosen={harness.id === chosen?.id}
											key={harness.id}
											leading={
												<HarnessMark
													harness={harness}
													size={32}
												/>
											}
											onClick={() =>
												setChosenId(harness.id)
											}
											onContextMenu={(event) =>
												showMenu(event, menu(harness), {
													label: harness.name,
												})
											}
											onDoubleClick={() => start(harness)}
											title={harness.name}
											trailing={
												running.has(harness.id) && (
													<Badge tone='success'>
														{running.get(
															harness.id,
														)}
													</Badge>
												)
											}
										/>
									))}
								</BoardGroup>
							))}
							{listed.length === 0 && harnesses !== null && (
								<EmptyState compact title={texts.noMatches} />
							)}
						</div>
					)
				}
				sideLabel={texts.harnesses}
				size='xl'
				title={texts.title}
				tools={
					<>
						<Input
							aria-label={texts.search}
							onChange={(event) => setSearch(event.target.value)}
							onKeyDown={handleKey}
							placeholder={texts.search}
							size='sm'
							type='search'
							value={search}
						/>
						<SegmentedControl
							aria-label={texts.viewLabel}
							onValueChange={setView}
							options={[
								{ label: texts.byState, value: 'state' },
								{ label: texts.byHarness, value: 'harness' },
							]}
							size='sm'
							value={view}
						/>
						{isLoading ? (
							<Spinner label={texts.loading} size='sm' />
						) : (
							<Tooltip content={texts.refresh} describes={false}>
								<Button
									icon='refresh'
									iconOnly
									onClick={() => void loadCatalog()}
									size='sm'
									variant='ghost'
								>
									{texts.refresh}
								</Button>
							</Tooltip>
						)}
						<Tooltip content={texts.settings} describes={false}>
							<Button
								icon='settings'
								iconOnly
								onClick={() => {
									close();
									setSettingsSection('agents');
									setSettingsOpen(true);
								}}
								size='sm'
								variant='ghost'
							>
								{texts.settings}
							</Button>
						</Tooltip>
						<Button
							disabled={!provider}
							icon='plus'
							onClick={() => setCreating(true)}
							size='sm'
							variant='outlined'
						>
							{texts.newHarness}
						</Button>
					</>
				}
			>
				{isByHarness && listed.length > 0 ? (
					<HarnessGrid
						agents={agents}
						harnesses={listed}
						onClose={close}
						onSee={(harness) => {
							setChosenId(harness.id);
							setView('state');
						}}
						onStart={start}
					/>
				) : chosen ? (
					<HarnessDetail
						harness={chosen}
						key={chosen.id}
						onClose={close}
					/>
				) : (
					harnesses?.length === 0 && (
						<EmptyState
							action={
								<Button
									onClick={() =>
										void addFolder().catch(
											(error: unknown) =>
												toast(errorWords(error), {
													tone: 'danger',
												}),
										)
									}
									size='sm'
								>
									{texts.addFolder}
								</Button>
							}
							icon='folder'
							title={texts.noHarnesses}
						>
							{texts.noHarnessesHint}
						</EmptyState>
					)
				)}
				{harnesses !== null && !provider && !isLoading && (
					<p role='status'>
						<Icon name='alert-triangle' size='sm' />
						{texts.noProvider}
					</p>
				)}
			</Board>
			{isCreating && (
				<NewAgentDialog
					onCreated={close}
					onOpenChange={(isOpen) => {
						setCreating(isOpen);
					}}
					open
				/>
			)}
		</>
	);
};
