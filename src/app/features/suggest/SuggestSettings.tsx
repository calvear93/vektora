import {
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type SuggestConfig } from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import {
	SUGGEST_STYLES,
	type SuggestItem,
	suggestStyle,
} from './suggest.model.ts';
import { SuggestList } from './SuggestList.tsx';
import styles from './SuggestSettings.module.css';

/** The settings of the lists, and what changes them. */
const useSuggest = () => {
	const suggest = useAtomValue(draftOf('suggest'))?.suggest;
	const updateConfig = useSetAtom(updateDraftAtom);
	const give = (change: Partial<SuggestConfig>) =>
		void updateConfig((current) => ({
			...current,
			suggest: { ...current.suggest, ...change },
		}));

	return { give, suggest };
};

/**
 * How the lists of what can be written next look, with one of them as a sample.
 *
 * @returns the settings of their look
 */
export const SuggestLookSettings = () => {
	const texts = useAppTexts().suggest;
	const { give, suggest } = useSuggest();
	const [at, setAt] = useState(0);

	if (!suggest) return null;

	const { sample } = texts;
	const items: SuggestItem[] = [
		{
			id: 'key',
			about: sample.key,
			kind: 'key',
			name: 'id',
			origin: 'invoices',
			sign: 'bigint',
		},
		{
			id: 'foreign',
			about: sample.foreign,
			kind: 'foreign',
			name: 'customer_id',
			origin: '→ customers.id',
			sign: 'bigint',
		},
		{
			id: 'branch',
			about: sample.branch,
			kind: 'branch',
			name: 'feature/invoices',
			origin: 'Local',
			sign: '↑2',
		},
		{
			id: 'script',
			about: sample.script,
			kind: 'script',
			name: 'dev:invoices',
			origin: 'package.json',
			sign: 'vite',
		},
		{
			id: 'file',
			about: sample.file,
			kind: 'file',
			name: 'invoices.ts',
			origin: 'src/sales',
			path: 'src/sales/invoices.ts',
		},
	];

	return (
		<>
			<SettingsGroup title={texts.look}>
				<SettingsRow hint={texts.styleHint} label={texts.style}>
					<SegmentedControl
						aria-label={texts.style}
						onValueChange={(style) => give({ style })}
						options={SUGGEST_STYLES.map((value) => ({
							label: texts.styles[value],
							value,
						}))}
						size='sm'
						value={suggestStyle(suggest.style)}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.colorHint} label={texts.color}>
					<Switch
						checked={suggest.color}
						onChange={({ target }) => give({ color: target.checked })}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.originHint} label={texts.origin}>
					<Switch
						checked={suggest.origin}
						onChange={({ target }) => give({ origin: target.checked })}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.panelHint} label={texts.panel}>
					<Switch
						checked={suggest.panel}
						onChange={({ target }) => give({ panel: target.checked })}
					/>
				</SettingsRow>
			</SettingsGroup>
			<SettingsGroup title={texts.sampleTitle}>
				<div className={styles.sample} data-suggest-sample=''>
					<SuggestList
						at={at}
						config={suggest}
						items={items}
						label={texts.sampleTitle}
						onPoint={setAt}
						onTake={setAt}
						word='i'
					/>
				</div>
			</SettingsGroup>
		</>
	);
};

/**
 * What the editor of code and the one of queries offer while one types.
 *
 * @returns the settings of the lists of the editors
 */
export const SuggestEditorSettings = () => {
	const texts = useAppTexts().suggest;
	const { give, suggest } = useSuggest();

	if (!suggest) return null;

	return (
		<SettingsGroup>
			<SettingsRow hint={texts.editorHint} label={texts.editor}>
				<Switch
					checked={suggest.editor}
					onChange={({ target }) => give({ editor: target.checked })}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.wordsHint} label={texts.words}>
				<Switch
					checked={suggest.words}
					onChange={({ target }) => give({ words: target.checked })}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.snippetsHint} label={texts.snippets}>
				<Switch
					checked={suggest.snippets}
					onChange={({ target }) => give({ snippets: target.checked })}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * What is offered after an `@`, wherever an agent is told something.
 *
 * @returns the settings of what can be named
 */
export const SuggestMentionSettings = () => {
	const texts = useAppTexts().suggest;
	const { give, suggest } = useSuggest();

	if (!suggest) return null;

	const { mentions } = suggest;

	return (
		<SettingsGroup>
			<SettingsRow hint={texts.mentionsHint} label={texts.mentions}>
				<Switch
					checked={mentions}
					onChange={({ target }) => give({ mentions: target.checked })}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.mentionOpenHint} label={texts.mentionOpen}>
				<Switch
					checked={suggest.mentionOpen}
					disabled={!mentions}
					onChange={({ target }) =>
						give({ mentionOpen: target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.mentionGitHint} label={texts.mentionGit}>
				<Switch
					checked={suggest.mentionGit}
					disabled={!mentions}
					onChange={({ target }) =>
						give({ mentionGit: target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.mentionTablesHint}
				label={texts.mentionTables}
			>
				<Switch
					checked={suggest.mentionTables}
					disabled={!mentions}
					onChange={({ target }) =>
						give({ mentionTables: target.checked })
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
