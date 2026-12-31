import { Alert, Select, SettingsGroup, SettingsRow } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	loadHarnessesAtom,
	orderedHarnessesAtom,
} from '../agents/agents.store.ts';
import { AccountPicker } from './accounts/AccountPicker.tsx';
import { shownAccountAtom } from './accounts/accounts.store.ts';
import { AccessGroups } from './AccessGroups.tsx';
import {
	claudeFolderAtom,
	claudeViewAtom,
	loadClaudeAtom,
} from './claude.store.ts';
import { ServersGroup } from './ServersGroup.tsx';
import { ToolsGroup } from './ToolsGroup.tsx';

/**
 * What Claude has at hand and what it may do: its servers and its rules, each with the
 * file it comes from, for a harness or for every project.
 *
 * @returns claude settings
 */
export const ClaudeSettings = () => {
	const texts = useAppTexts().claude;
	const harnesses = useAtomValue(orderedHarnessesAtom);
	const [folder, setFolder] = useAtom(claudeFolderAtom);
	const read = useAtomValue(claudeViewAtom);
	const account = useAtomValue(shownAccountAtom);
	const load = useSetAtom(loadClaudeAtom);
	const loadHarnesses = useSetAtom(loadHarnessesAtom);

	useEffect(() => {
		void loadHarnesses();
	}, [loadHarnesses]);

	useEffect(() => {
		void load();
	}, [account, folder, load]);

	return (
		<>
			<Alert tone='info'>{texts.how}</Alert>
			<AccountPicker />
			<SettingsGroup title={texts.placeTitle}>
				<SettingsRow hint={texts.placeHint} label={texts.place}>
					<Select
						onChange={(event) => setFolder(event.target.value)}
						options={[
							{ label: texts.everywhere, value: '' },
							...(harnesses ?? []).map(({ name, path }) => ({
								label: name,
								value: path,
							})),
						]}
						truncate
						value={folder}
					/>
				</SettingsRow>
			</SettingsGroup>
			{read?.problem && <Alert tone='danger'>{read.problem}</Alert>}
			{read?.view && (
				<>
					<ServersGroup view={read.view} />
					<AccessGroups view={read.view} />
				</>
			)}
			<ToolsGroup />
		</>
	);
};
