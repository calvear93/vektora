import { type ReactNode } from 'react';
import { NetworkSettings } from '../api/network/NetworkSettings.tsx';
import { AccountsSettings } from '../claude/accounts/AccountsSettings.tsx';
import { ClaudeSettings } from '../claude/ClaudeSettings.tsx';
import { IntegrationGroup } from '../claude/IntegrationGroup.tsx';
import { ClaudeOptionsSettings } from '../claude/options/ClaudeOptionsSettings.tsx';
import { DataSettings } from '../data/DataSettings.tsx';
import { ExportSettings } from '../data/export/ExportSettings.tsx';
import { JdbcSettings } from '../data/jdbc/JdbcSettings.tsx';
import { SecretsSettings } from '../secrets/SecretsSettings.tsx';
import { TasksSettings } from '../tasks/TasksSettings.tsx';
import { ThemesSettings } from '../themes/ThemesSettings.tsx';
import { VaultSettings } from '../vault/VaultSettings.tsx';
import { AboutSettings } from './AboutSettings.tsx';
import {
	AgentCardsSettings,
	AgentPromptsSettings,
	AgentWorkSettings,
	AvatarSettings,
} from './AgentBehaviorSettings.tsx';
import {
	AgentsSettings,
	ClaudeLookSettings,
	ProvidersSettings,
} from './AgentsSettings.tsx';
import { BarsSettings } from './BarsSettings.tsx';
import { CompletionSettings } from './CompletionSettings.tsx';
import { ConfigFileSettings } from './ConfigFileSettings.tsx';
import {
	SuggestEditorSettings,
	SuggestLookSettings,
	SuggestMentionSettings,
} from '../suggest/SuggestSettings.tsx';
import { EditorSettings } from './EditorSettings.tsx';
import { ExplorerSettings } from './ExplorerSettings.tsx';
import { FilesSettings } from './FilesSettings.tsx';
import { FolderLooks } from './FolderLooks.tsx';
import { FontsSettings } from './FontsSettings.tsx';
import {
	BranchSettings,
	CommitSettings,
	ConflictSettings,
	TrustSettings,
} from './GitSettings.tsx';
import { HistorySettings } from './HistorySettings.tsx';
import { HttpSettings } from './HttpSettings.tsx';
import { KEY_GROUPS, type KeyGroup } from './keys.model.ts';
import { KeyboardSettings } from './KeyboardSettings.tsx';
import { LinksSettings } from './LinksSettings.tsx';
import { NotificationsSettings } from './NotificationsSettings.tsx';
import { ProfilesSettings } from './ProfilesSettings.tsx';
import { type PartOf, type SectionId } from './sections.model.ts';
import { SpellingSettings } from './SpellingSettings.tsx';
import { StartupSettings } from './StartupSettings.tsx';
import { StatusBarSettings } from './StatusBarSettings.tsx';
import { SurfaceSettings } from './SurfaceSettings.tsx';
import { SwitcherSettings } from './SwitcherSettings.tsx';
import { TabIconsSettings, TabsLayoutSettings } from './TabsSettings.tsx';
import {
	ClipboardSettings,
	OutputSettings,
	CursorSettings,
	ShellSettings,
	TerminalSettings,
} from './TerminalSettings.tsx';
import { WindowLookSettings } from './WindowLookSettings.tsx';

type Draw = () => ReactNode;

/** What each section holds: one thing, or one for each of its parts. */
type Contents = {
	[Id in SectionId]: [PartOf<Id>] extends [never]
		? Draw
		: Record<PartOf<Id> & string, Draw>;
};

const CONTENTS: Contents = {
	about: () => <AboutSettings />,
	accessibility: () => null,
	explorer: () => <ExplorerSettings />,
	files: () => <FilesSettings />,
	history: () => <HistorySettings />,
	links: () => <LinksSettings />,
	notifications: () => <NotificationsSettings />,
	spelling: () => <SpellingSettings />,
	startup: () => <StartupSettings />,
	tasks: () => <TasksSettings />,
	agentMessages: () => (
		<>
			<AgentCardsSettings />
			<AgentPromptsSettings />
		</>
	),
	agents: {
		folders: () => <AgentsSettings />,
		tools: () => <ProvidersSettings />,
	},
	agentWork: () => (
		<>
			<AgentWorkSettings />
			<AvatarSettings />
		</>
	),
	appearance: {
		text: () => <FontsSettings of='interface' />,
		theme: () => <ThemesSettings />,
		window: () => (
			<>
				<WindowLookSettings />
				<SurfaceSettings />
			</>
		),
	},
	claude: {
		access: () => <ClaudeSettings />,
		accounts: () => <AccountsSettings />,
		integration: () => <IntegrationGroup />,
		look: () => <ClaudeLookSettings />,
		options: () => <ClaudeOptionsSettings />,
	},
	completion: {
		editor: () => <SuggestEditorSettings />,
		look: () => <SuggestLookSettings />,
		mentions: () => <SuggestMentionSettings />,
		terminal: () => <CompletionSettings />,
	},
	editor: {
		aids: () => <EditorSettings part='aids' />,
		saving: () => <EditorSettings part='saving' />,
		type: () => <EditorSettings part='type' />,
		view: () => <EditorSettings part='view' />,
	},
	git: {
		branches: () => <BranchSettings />,
		commits: () => <CommitSettings />,
		conflicts: () => <ConflictSettings />,
		trust: () => <TrustSettings />,
	},
	keyboard: Object.fromEntries(
		(Object.keys(KEY_GROUPS) as KeyGroup[]).map((group) => [
			group,
			() => <KeyboardSettings of={group} />,
		]),
	) as Record<KeyGroup, Draw>,
	data: {
		connections: () => <DataSettings part='connections' />,
		drivers: () => <JdbcSettings />,
		exports: () => <ExportSettings />,
		objects: () => <DataSettings part='objects' />,
		results: () => <DataSettings part='results' />,
	},
	network: {
		certificates: () => <NetworkSettings part='certificates' />,
		proxy: () => <NetworkSettings part='proxy' />,
		sessions: () => <NetworkSettings part='sessions' />,
	},
	panels: {
		bars: () => <BarsSettings />,
		status: () => <StatusBarSettings />,
	},
	shells: () => (
		<>
			<ShellSettings />
			<ProfilesSettings />
		</>
	),
	tabs: {
		icons: () => <TabIconsSettings />,
		switcher: () => <SwitcherSettings />,
		layout: () => (
			<>
				<TabsLayoutSettings />
				<FolderLooks />
			</>
		),
	},
	terminal: {
		behavior: () => <TerminalSettings />,
		clipboard: () => <ClipboardSettings />,
		output: () => <OutputSettings />,
	},
	terminalFont: {
		cursor: () => <CursorSettings />,
		font: () => <FontsSettings of='terminal' />,
	},
	variables: {
		environments: () => <HttpSettings />,
		secrets: () => <SecretsSettings />,
	},
	vault: () => (
		<>
			<VaultSettings />
			<ConfigFileSettings />
		</>
	),
};

/**
 * What a section of the settings holds, or one of its parts.
 *
 * @param props - section content props
 * @param props.id - the section
 * @param props.part - its part, when it is told in parts
 *
 * @returns section content
 */
export const SectionContent = ({
	id,
	part,
}: {
	id: SectionId;
	part?: string;
}) => {
	const content: Draw | Record<string, Draw> = CONTENTS[id];

	return typeof content === 'function' ? content() : content[part!]?.();
};
