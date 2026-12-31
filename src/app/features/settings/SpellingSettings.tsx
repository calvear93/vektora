import {
	SettingsGroup,
	SettingsRow,
	Switch,
	TagsInput,
	toast,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import {
	type SpellingConfig,
	type SpellingLanguage,
} from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { type SpellingPlace } from '../spelling/spelling.model.ts';
import {
	keepWordAtom,
	ownWordsAtom,
	readWordsAtom,
} from '../spelling/spelling.store.ts';

/**
 * Where spelling is checked, in which languages, and the words of the person.
 *
 * @returns the settings of the spelling
 */
export const SpellingSettings = () => {
	const { spelling: texts } = useAppTexts();
	const config = useAtomValue(draftOf('spelling'))?.spelling;
	const updateConfig = useSetAtom(updateDraftAtom);
	const words = useAtomValue(ownWordsAtom);
	const readWords = useSetAtom(readWordsAtom);
	const keepWord = useSetAtom(keepWordAtom);

	useEffect(() => {
		void readWords('');
	}, [readWords]);

	if (!config) return null;

	const set = (change: Partial<SpellingConfig>) =>
		void updateConfig((current) => ({
			...current,
			spelling: { ...current.spelling, ...change },
		}));
	const toggle = (name: SpellingPlace) => (
		<Switch
			checked={config[name]}
			disabled={!config.enabled}
			onChange={(event) => set({ [name]: event.target.checked })}
		/>
	);
	const language = (name: SpellingLanguage) => (
		<Switch
			checked={config.languages.includes(name)}
			disabled={!config.enabled}
			onChange={(event) =>
				set({
					languages: event.target.checked
						? [...config.languages, name]
						: config.languages.filter((one) => one !== name),
				})
			}
		/>
	);
	const keep = async (next: readonly string[]) => {
		const change = (word: string, isKept: boolean) =>
			keepWord({ isKept, isProject: false, path: '', word });

		try {
			// one after the other: they are written in the same file
			for (const word of words)
				if (!next.includes(word)) await change(word, false);
			for (const word of next)
				if (!words.includes(word)) await change(word, true);
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};

	return (
		<>
			<SettingsGroup>
				<SettingsRow hint={texts.enabledHint} label={texts.enabled}>
					<Switch
						checked={config.enabled}
						onChange={(event) =>
							set({ enabled: event.target.checked })
						}
					/>
				</SettingsRow>
			</SettingsGroup>

			<SettingsGroup title={texts.where}>
				<SettingsRow hint={texts.proseHint} label={texts.prose}>
					{toggle('prose')}
				</SettingsRow>
				<SettingsRow label={texts.commit}>
					{toggle('commit')}
				</SettingsRow>
				<SettingsRow hint={texts.codeHint} label={texts.code}>
					{toggle('code')}
				</SettingsRow>
				<SettingsRow hint={texts.agentsHint} label={texts.agents}>
					{toggle('agents')}
				</SettingsRow>
			</SettingsGroup>

			<SettingsGroup title={texts.languages}>
				<SettingsRow hint={texts.languagesHint} label={texts.spanish}>
					{language('es')}
				</SettingsRow>
				<SettingsRow label={texts.english}>
					{language('en')}
				</SettingsRow>
			</SettingsGroup>

			<SettingsGroup title={texts.dictionary}>
				<SettingsRow hint={texts.wordsHint} label={texts.words}>
					<TagsInput
						aria-label={texts.words}
						onValueChange={(next) => void keep(next)}
						size='sm'
						value={words}
					/>
				</SettingsRow>
			</SettingsGroup>
		</>
	);
};
