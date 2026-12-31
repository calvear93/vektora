import {
	SegmentedControl,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { draftConfigAtom, updateDraftAtom } from '../../store/config.store.ts';
import {
	EXPLORER_OPTIONS,
	EXPLORER_STYLE_NAMES,
	EXPLORER_STYLES,
	type ExplorerLook,
	type ExplorerPart,
	type ExplorerStyle,
	readExplorer,
	styleOf,
} from '../files/explorer-look.model.ts';
import { ExplorerSample } from '../files/ExplorerSample.tsx';

/** What a list says while the look is of no style. */
const OWN = 'own';

/** The parts with more options than a row has room for. */
const LISTS: ReadonlySet<ExplorerPart> = new Set(['folders', 'icons']);

const ORDER = [
	'icons',
	'folders',
	'arrows',
	'status',
	'guides',
	'rows',
	'selection',
] as const satisfies readonly ExplorerPart[];

/**
 * How the explorer looks: a style to start from, and each part of it apart, with a sample
 * of what is chosen.
 *
 * @returns the settings of its look
 */
export const FilesLookSettings = () => {
	const texts = useAppTexts().explorerLook;
	const config = useAtomValue(draftConfigAtom);
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!config) return null;

	const look = readExplorer(config.window.explorer);
	const style = styleOf(look);
	const set = (change: Partial<ExplorerLook>) =>
		void updateConfig((current) => ({
			...current,
			window: {
				...current.window,
				explorer: { ...current.window.explorer, ...change },
			},
		}));
	const hints: Partial<Record<ExplorerPart, string>> = {
		icons: texts.iconsHint,
		rows: texts.rowsHint,
		status: texts.statusHint,
	};
	const fieldOf = (part: ExplorerPart) => {
		const names: Record<string, string> = texts[`${part}Of`];
		const options = EXPLORER_OPTIONS[part].map((value) => ({
			label: names[value] ?? value,
			value: value as string,
		}));
		const change = (value: string) =>
			set({ [part]: value } as Partial<ExplorerLook>);

		return LISTS.has(part) ? (
			<Select
				aria-label={texts[part]}
				onChange={(event) => change(event.target.value)}
				options={options}
				size='sm'
				value={look[part]}
			/>
		) : (
			<SegmentedControl
				aria-label={texts[part]}
				onValueChange={change}
				options={options}
				size='sm'
				value={look[part] as string}
			/>
		);
	};

	return (
		<SettingsGroup title={texts.title}>
			<ExplorerSample label={texts.sample} look={look} />
			<SettingsRow hint={texts.styleHint} label={texts.style}>
				<Select
					aria-label={texts.style}
					onChange={({ target }) => {
						if (target.value !== OWN)
							set(EXPLORER_STYLES[target.value as ExplorerStyle]);
					}}
					options={[
						...EXPLORER_STYLE_NAMES.map((value) => ({
							label: texts.styles[value],
							value: value as string,
						})),
						...(style ? [] : [{ label: texts.own, value: OWN }]),
					]}
					size='sm'
					value={style ?? OWN}
				/>
			</SettingsRow>
			{ORDER.map((part) => (
				<SettingsRow hint={hints[part]} key={part} label={texts[part]}>
					{fieldOf(part)}
				</SettingsRow>
			))}
			<SettingsRow label={texts.tint}>
				<Switch
					checked={look.tint}
					onChange={({ target }) => set({ tint: target.checked })}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
