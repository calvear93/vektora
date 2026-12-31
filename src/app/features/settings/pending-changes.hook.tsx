import {
	dropPreferences,
	getThemeDraft,
	getThemeSnapshot,
	heldPreferences,
	type SettingsChange,
	type SettingsPending,
	type SettingsSection,
	type SettingsWaiting,
	toast,
	useDialogs,
	useTexts,
	useLocale,
	useLocaleDraft,
	useThemeDraft,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import {
	configAtom,
	draftConfigAtom,
	dropHeldAtom,
	heldPlacesAtom,
} from '../../store/config.store.ts';
import { accountsAtom } from '../claude/accounts/accounts.store.ts';
import {
	changeLines,
	optionName,
} from '../claude/options/claude-options.model.ts';
import { themesAtom } from '../themes/themes.store.ts';
import { LOOK_KEYS, pendingChanges } from './pending-changes.model.ts';
import {
	type ApplyProblem,
	applyingAtom,
	applySettingsAtom,
	claudeDraftsAtom,
	closingAtom,
	discardSettingsAtom,
	settingsOpenAtom,
} from './settings-draft.store.ts';
import { valueAt } from './settings-changes.model.ts';
import { type SettingEntry } from './settings-index.ts';

const isOne = (value: unknown) => typeof value !== 'object' || value === null;

/** What the controls of the look call having chosen nothing. */
const UNSET: Readonly<Record<string, string>> = {
	accent: '',
	contrast: 'auto',
	motion: 'auto',
};

const CLAUDE = 'claude:';

/** What the window of the settings tells of its changes. */
export interface PendingChanges {
	pending: SettingsPending;
	/** The sections, each with the options of it that wait. */
	sections: SettingsSection[];
}

/**
 * What is changed in the settings and not applied, how to apply it and how to take it
 * back; and the question that is asked when they are closed with something left.
 *
 * @param entries - every option there is
 * @param sections - the categories
 *
 * @returns what the window of the settings tells of it
 */
export const usePendingChanges = (
	entries: readonly SettingEntry[],
	sections: readonly SettingsSection[],
): PendingChanges => {
	const texts = useAppTexts();
	const kit = useTexts().settings;
	const dialogs = useDialogs();
	// the look and the language are of the kit: a change of theirs draws this again
	useThemeDraft();
	const { locale } = useLocale();
	const localeDraft = useLocaleDraft().locale;
	const isOpen = useAtomValue(settingsOpenAtom);
	const places = useAtomValue(heldPlacesAtom);
	const written = useAtomValue(configAtom);
	const draft = useAtomValue(draftConfigAtom);
	const themes = useAtomValue(themesAtom);
	const [drafts, setDrafts] = useAtom(claudeDraftsAtom);
	const accounts = useAtomValue(accountsAtom);
	const apply = useSetAtom(applySettingsAtom);
	const progress = useAtomValue(applyingAtom);
	const discard = useSetAtom(discardSettingsAtom);
	const dropHeld = useSetAtom(dropHeldAtom);
	const setOpen = useSetAtom(settingsOpenAtom);
	const [closing, setClosing] = useAtom(closingAtom);
	const [isApplying, setApplying] = useState(false);
	const [problems, setProblems] = useState<readonly ApplyProblem[]>([]);
	const sectionOf = (id?: string) =>
		sections.find((section) => section.id === id)?.label ??
		(id === 'appearance'
			? kit.appearance
			: id === 'accessibility'
				? kit.accessibility
				: undefined);
	const problemOf = (account?: string) => {
		const found = problems.find(({ of }) =>
			account === undefined
				? of === 'app'
				: of !== 'app' && of.account === account,
		);

		return found && errorWords(found.error);
	};
	/** What a place says, as its control has it. */
	const read = (place: string, side: 'after' | 'before'): unknown => {
		const look = LOOK_KEYS[place]?.slice(1);

		if (place === 'ui.locale')
			return side === 'after' ? localeDraft : locale;
		if (look) {
			const snapshot =
				side === 'after' ? getThemeDraft() : getThemeSnapshot();

			return snapshot[look as keyof typeof snapshot] ?? UNSET[look];
		}

		const value = valueAt(side === 'after' ? draft : written, place);

		if (place === 'window.themeDark' || place === 'window.themeLight')
			return themes.find(({ id }) => id === value)?.name ?? 'Vektora';

		return value;
	};
	/** What it was and what it will be, when it is one value. */
	const valuesOf = ([place, ...others]: readonly string[]): Pick<
		SettingsChange,
		'after' | 'before'
	> => {
		if (place === undefined || others.length > 0) return {};

		const after = read(place, 'after');
		const before = read(place, 'before');

		return (isOne(after) && isOne(before)) ||
			(Array.isArray(after) && Array.isArray(before))
			? { after: after ?? '', before: before ?? '' }
			: {};
	};

	const own = pendingChanges(
		[
			...(isOpen ? heldPreferences() : []),
			...places.map((place) => place.join('.')),
		],
		entries,
	);
	const ofClaude = Object.entries(drafts).flatMap(
		([account, { changes, read: file }]) =>
			changeLines(changes, file.values).map(
				({ after, before, key }): SettingsChange => ({
					id: `${CLAUDE}${account}:${key}`,
					after: after || texts.claudeOptions.takenAway,
					before,
					detail: [
						account &&
							accounts.find(({ id }) => id === account)?.label,
						key,
					]
						.filter(Boolean)
						.join(' · '),
					problem: problemOf(account),
					section: sectionOf('claude'),
					label:
						(texts.claudeOptions.names as Record<string, string>)[
							optionName(key)
						] ?? key,
				}),
			),
	);
	const appProblem = problemOf();
	const changes = [
		...own.map(
			({ id, label, places: held, section }): SettingsChange => ({
				id,
				label,
				problem:
					appProblem && held.some((place) => !place.startsWith('ui.'))
						? appProblem
						: undefined,
				section: sectionOf(section),
				...valuesOf(held),
			}),
		),
		...ofClaude,
	];

	/** Takes one back, and leaves the rest as it is. */
	const undo = (id: string) => {
		if (id.startsWith(CLAUDE)) {
			const [account = '', ...key] = id.slice(CLAUDE.length).split(':');

			setDrafts((held) => {
				const one = held[account];

				if (!one) return held;

				const { [key.join(':')]: _gone, ...others } = one.changes;

				return { ...held, [account]: { ...one, changes: others } };
			});

			return;
		}

		const held = own.find((change) => change.id === id)?.places ?? [];

		dropPreferences(held.filter((place) => place.startsWith('ui.')));
		dropHeld(places.filter((place) => held.includes(place.join('.'))));
	};

	/** Applies all of it, and gives whether nothing was left. */
	const applyAll = async () => {
		setApplying(true);
		setProblems([]);

		try {
			const { hasClaude, problems: left } = await apply();

			setProblems(left);
			if (left.length > 0) return false;
			if (hasClaude)
				toast(texts.claudeOptions.saved, { tone: 'success' });

			return true;
		} finally {
			setApplying(false);
		}
	};

	// who closes them waits for the answer
	useEffect(() => {
		if (!closing) return;

		// one question for each time it is asked
		setClosing(null);
		void (async () => {
			const answer = await dialogs.choose({
				icon: 'settings',
				message: texts.settings.leave.message,
				options: [
					{
						label: texts.settings.leave.discard,
						tone: 'danger',
						value: 'discard',
					},
					{ label: texts.settings.leave.apply, value: 'apply' },
				],
				labels: { cancel: texts.settings.leave.stay },
				title: texts.settings.leave.title,
			});
			const isLeaving =
				answer === 'discard' ||
				(answer === 'apply' && (await applyAll()));

			if (isLeaving) {
				setProblems([]);
				setOpen(false);
			}
			closing(isLeaving);
		})();
	});

	return {
		pending: {
			changes,
			isApplying,
			progress: progress ?? undefined,
			onApply: () => void applyAll(),
			onDiscard: () => {
				setProblems([]);
				discard();
			},
			onUndo: undo,
		},
		sections: sections.map((section) => {
			const waiting = new Map(
				own
					.filter((change) => change.section === section.id)
					.map(({ label, places: held, tab }): [string, SettingsWaiting] => [
						label,
						{ now: valuesOf(held).before, tab },
					]),
			);

			if (section.id === 'claude')
				for (const { before, label } of ofClaude)
					waiting.set(label, { now: before, tab: 'options' });

			return waiting.size > 0 ? { ...section, waiting } : section;
		}),
	};
};
