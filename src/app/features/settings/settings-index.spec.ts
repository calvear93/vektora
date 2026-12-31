import { readFileSync } from 'node:fs';
import { UI_TEXTS_EN } from '#libs/ui-core';
import { expect, test } from 'vitest';
import { APP_TEXTS_EN } from '../../i18n/en.ts';
import { APP_TEXTS_ES } from '../../i18n/es.ts';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { partsOf, SECTIONS } from './sections.model.ts';
import { valueAt } from './settings-changes.model.ts';
import { settingEntries } from './settings-index.ts';

const read = (path: string) =>
	readFileSync(new URL(path, import.meta.url), 'utf8');

/** The texts each file of the settings names its own by, and the ones of the app. */
const SOURCES = {
	'../api/network/NetworkSettings.tsx': { texts: 'access' },
	'../claude/AccessGroups.tsx': { texts: 'claude' },
	'../claude/ClaudeSettings.tsx': { texts: 'claude' },
	'../data/DataSettings.tsx': { texts: 'data.settings' },
	'../secrets/SecretsSettings.tsx': { texts: 'secrets' },
	'../suggest/SuggestSettings.tsx': { texts: 'suggest' },
	'../tasks/TasksSettings.tsx': { texts: 'tasks' },
	'./CompletionSettings.tsx': { texts: 'completion' },
	'../themes/ThemesSettings.tsx': { texts: 'themes' },
	'../vault/VaultSettings.tsx': { texts: 'vault' },
	'./AboutSettings.tsx': { about: 'about' },
	'./BarsSettings.tsx': { bars: 'layout' },
	'./ConfigFileSettings.tsx': { files: 'settings' },
	'./HistorySettings.tsx': { texts: 'fileSettings' },
	'./LinksSettings.tsx': { browser: 'browser' },
	'./StartupSettings.tsx': { texts: ['interface', 'tasks'] },
	'./SurfaceSettings.tsx': { texts: 'interface' },
	'./TabsSettings.tsx': { texts: 'interface' },
	'./FolderLooks.tsx': { texts: 'interface' },
	'./AgentBehaviorSettings.tsx': {
		look: 'interface',
		texts: 'agentSettings',
	},
	'./EditorSettings.tsx': {
		texts: 'editorSettings',
		vscode: 'vscodeImport',
	},
	'./FilesSettings.tsx': { look: 'interface', texts: 'fileSettings' },
	'./GitSettings.tsx': { texts: 'interface' },
	'./KeyboardSettings.tsx': { texts: 'keyboard' },
	'./NotificationsSettings.tsx': {
		notices: 'notices',
		terminal: 'settings',
		texts: 'interface',
	},
	'./AgentsSettings.tsx': { agents: 'agents', texts: 'agentSettings' },
	'./FontsSettings.tsx': { texts: 'fonts' },
	'./HttpSettings.tsx': { texts: 'httpSettings' },
	'./ProfilesSettings.tsx': { texts: 'profiles' },
	'./SpellingSettings.tsx': { texts: 'spelling' },
	'./TerminalSettings.tsx': { texts: 'settings' },
	'./WindowLookSettings.tsx': { texts: 'interface' },
} as const;

const PANES =
	'../../../libs/ui-core/components/settings-dialog/settings.panes.tsx';

/** The names of the rows a file draws; the ones that come from data are not options. */
const labelsIn = (code: string, names: Record<string, object>) =>
	[
		...code.matchAll(
			/<SettingsRow[\s\S]*?\slabel=\{(?<name>\w+)\.(?<key>\w+)\}/gu,
		),
	].flatMap(({ groups }) => {
		const texts = names[groups!.name] as Record<string, string> | undefined;

		return texts ? [texts[groups!.key]] : [];
	});

test('every option of the settings is found, and each in the category it is in', () => {
	const found = new Set(
		settingEntries(APP_TEXTS_EN, UI_TEXTS_EN.settings).map(
			({ label }) => label,
		),
	);
	const drawn = [
		...labelsIn(read(PANES), { texts: UI_TEXTS_EN.settings }),
		...Object.entries(SOURCES).flatMap(([path, names]) =>
			labelsIn(
				read(path),
				Object.fromEntries(
					Object.entries(names).map(([name, key]) => [
						name,
						// a file with two parts may call the texts of both the same
						Object.assign(
							{},
							...[key].flat().map((one: string) =>
								// a part of the texts of a feature is told as `data.settings`
								one
									.split('.')
									.reduce<unknown>(
										(texts, part) =>
											(texts as Record<string, unknown>)[
												part
											],
										APP_TEXTS_EN,
									),
							),
						) as object,
					]),
				),
			),
		),
	];

	// the rows are read at all: the test is of no use when none is
	expect(drawn.length).toBeGreaterThan(30);
	expect(drawn.filter((label) => !found.has(label))).toStrictEqual([]);
});

test.each([
	['en', APP_TEXTS_EN],
	['es', APP_TEXTS_ES],
])('each option has a name of its own in its category (%s)', (_, texts) => {
	const names = settingEntries(texts, UI_TEXTS_EN.settings).map(
		({ label, section }) => `${section}:${label}`,
	);

	expect(names.every((name) => !name.endsWith(':undefined'))).toBe(true);
	expect(new Set(names).size).toBe(names.length);
});

test('each option is in a section there is, and in one of its parts when it has some', () => {
	const entries = settingEntries(APP_TEXTS_EN, UI_TEXTS_EN.settings);
	const lost = entries.filter(({ section, tab }) => {
		const id = SECTIONS.find((one) => one.id === section)?.id;
		const parts = id ? partsOf(id) : undefined;

		return (
			!parts ||
			(parts.length > 0 ? !parts.includes(tab ?? '') : tab !== undefined)
		);
	});

	expect(lost).toStrictEqual([]);

	// and nothing is empty: every section and every part has something to find
	const held = new Set(
		entries.map(({ section, tab = '' }) => `${section}:${tab}`),
	);

	expect(
		SECTIONS.flatMap(({ id }) => {
			const parts = partsOf(id);

			return (parts.length > 0 ? parts : ['']).map(
				(part) => `${id}:${part}`,
			);
		}).filter((place) => !held.has(place)),
	).toStrictEqual([]);
});

test('what can be put back is somewhere in the settings', () => {
	const defaults = createBrowserConfig();
	const keys = settingEntries(APP_TEXTS_EN, UI_TEXTS_EN.settings)
		.flatMap((entry) => entry.keys ?? [])
		.filter((key) => !key.startsWith('@'));

	expect(keys.length).toBeGreaterThan(100);
	// a shortcut with no key of its own may be unsaid
	expect(
		keys.filter(
			(key) =>
				!key.startsWith('keybindings.') &&
				// the page of a browser says nothing of the cookies
				!key.startsWith('http.cookies.') &&
				valueAt(defaults, key) === undefined,
		),
	).toStrictEqual([]);
});
