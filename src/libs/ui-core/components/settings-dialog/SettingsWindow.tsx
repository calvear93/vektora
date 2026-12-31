import {
	Fragment,
	type KeyboardEvent,
	useEffect,
	useId,
	useRef,
	useState,
} from 'react';
import { type UiTexts } from '../../i18n/en.ts';
import { useTexts } from '../../i18n/texts.hook.ts';
import { Icon } from '../../icon/Icon.tsx';
import { cx } from '../../internal/cx.ts';
import { defined } from '../../internal/defined.ts';
import { Modal } from '../../internal/modal/Modal.tsx';
import { moveRovingFocus } from '../../internal/roving-focus.ts';
import { ScrollArea } from '../../internal/scroll-area/ScrollArea.tsx';
import { Button } from '../button/Button.tsx';
import { Tab, Tabs, TabsList, TabsPanel } from '../tabs/Tabs.tsx';
import { Input } from '../input/Input.tsx';
import { IconTile } from '../icon-tile/IconTile.tsx';
import { VisuallyHidden } from '../visually-hidden/VisuallyHidden.tsx';
import { PendingFoot } from './PendingFoot.tsx';
import {
	NO_MARKS,
	SettingsMarks,
	SettingsPart,
} from './settings-marks.context.ts';
import { createWords } from './settings-words.ts';
import { searchSettings } from './settings-search.model.ts';
import { SETTINGS_LANGUAGES } from './settings.languages.ts';
import {
	AccessibilitySettings,
	AppearanceSettings,
} from './settings.panes.tsx';
import {
	type SettingsDialogProps,
	type SettingsEntry,
	type SettingsSection,
	type SettingsTab,
} from './SettingsDialog.tsx';
import styles from './SettingsDialog.module.css';

const TABS = '[role="tab"]';

/** The categories the kit brings: a section of the app with one of these ids adds to it. */
const OWN: ReadonlySet<string> = new Set(['accessibility', 'appearance']);

/** For how many frames an option is waited for: a second, with its category on its way. */
const FIND_FRAMES = 60;

/** The options a search found, each with the category it is in. */
const Results = ({
	at,
	id,
	onChoose,
	results,
	sections,
	texts,
}: {
	/** The one the keyboard is on. */
	at: number;
	id: string;
	onChoose: (entry: SettingsEntry) => void;
	results: readonly SettingsEntry[];
	sections: readonly SettingsSection[];
	texts: UiTexts['settings'];
}) => (
	<div className={styles.pane}>
		<header className={styles.header}>
			<h3 className={styles.heading}>{texts.results}</h3>
		</header>
		{results.length === 0 ? (
			<p className={styles.description}>{texts.noResults}</p>
		) : (
			<ul className={styles.results}>
				{results.map((entry, index) => {
					const section = sections.find(
						(one) => one.id === entry.section,
					);

					return (
						<li key={`${entry.section}:${entry.label}`}>
							<button
								className={styles.result}
								data-current={index === at || undefined}
								id={`${id}-result-${index}`}
								onClick={() => onChoose(entry)}
								ref={(node) => {
									if (index === at)
										node?.scrollIntoView({
											block: 'nearest',
										});
								}}
								type='button'
							>
								{section && (
									<Icon name={section.icon} size='sm' />
								)}
								<span>{entry.label}</span>
								<small>
									{[
										section?.label,
										section?.tabs?.find(
											(tab) => tab.id === entry.tab,
										)?.label,
									]
										.filter(Boolean)
										.join(' › ')}
								</small>
							</button>
						</li>
					);
				})}
			</ul>
		)}
	</div>
);

/** How many options wait to be applied, beside the name of where they are. */
const WaitingCount = ({
	count,
	texts,
}: {
	count: number;
	texts: UiTexts['settings'];
}) =>
	count > 0 ? (
		<span className={styles.count} title={texts.waitingCount(count)}>
			<span aria-hidden>{count}</span>
			<VisuallyHidden>{texts.waitingCount(count)}</VisuallyHidden>
		</span>
	) : null;

/**
 * The window of a SettingsDialog, whole: its modal, its categories and their
 * options. SettingsDialog loads it on demand and mounts it when it first opens;
 * nothing of the first screen imports it. The modal comes with it: one that was
 * there before its content could not put the focus on the category.
 *
 * @returns the window of the settings
 */
export const SettingsWindow = ({
	className,
	defaultSection,
	entries,
	labels,
	languages = SETTINGS_LANGUAGES,
	onOpenChange,
	open,
	pending,
	sections = [],
	target,
}: SettingsDialogProps) => {
	const id = useId();
	const texts = { ...useTexts().settings, ...defined(labels) };
	const tab = useRef<HTMLButtonElement>(null);
	const search = useRef<HTMLInputElement>(null);
	// what each choice is called, as its row says it
	const [words] = useState(createWords);
	const [query, setQuery] = useState('');
	// the one of the results the keyboard is on
	const [at, setAt] = useState(0);
	// an option the search went to; the same one can be gone to again
	const [found, setFound] = useState<{ label: string } | null>(null);
	const ownGroup = (own: string) =>
		sections.find((section) => section.id === own)?.group;
	/** What the app says of the changes of a category of the kit. */
	const pick = (own: string) => {
		const section = sections.find((one) => one.id === own);

		return {
			changed: section?.changed,
			onReset: section?.onReset,
			onResetOption: section?.onResetOption,
			waiting: section?.waiting,
		};
	};
	// a section of the app named as one of the kit's adds to it: it is not listed apart
	const extra = (own: string) =>
		sections
			.filter((section) => section.id === own)
			.map((section) => (
				<Fragment key={section.id}>{section.content}</Fragment>
			));
	const looks = sections.find((section) => section.id === 'appearance');
	// told in parts once the app has parts for it: the ones of the kit take what the app
	// has with the same name
	const lookParts = looks?.tabs && [
		...(['theme', 'text'] as const).map((part): SettingsTab => ({
			id: part,
			label: texts[part],
			content: (
				<>
					<AppearanceSettings
						languages={languages}
						part={part}
						texts={texts}
					/>
					{looks.tabs?.find(({ id: own }) => own === part)?.content}
				</>
			),
		})),
		...looks.tabs.filter(
			({ id: own }) => own !== 'text' && own !== 'theme',
		),
	];
	const all: readonly SettingsSection[] = [
		{
			id: 'appearance',
			...pick('appearance'),
			tabs: lookParts,
			content: (
				<>
					<AppearanceSettings languages={languages} texts={texts} />
					{extra('appearance')}
				</>
			),
			description: texts.appearanceHint,
			group: ownGroup('appearance'),
			icon: 'sun',
			label: texts.appearance,
			tile: 'orange',
		},
		{
			id: 'accessibility',
			...pick('accessibility'),
			content: (
				<>
					<AccessibilitySettings texts={texts} />
					{extra('accessibility')}
				</>
			),
			description: texts.accessibilityHint,
			group: ownGroup('accessibility') ?? ownGroup('appearance'),
			icon: 'contrast',
			label: texts.accessibility,
			tile: 'blue',
		},
		...sections.filter(({ id }) => !OWN.has(id)),
	];
	const [chosen, setChosen] = useState(defaultSection);
	const current = all.find((section) => section.id === chosen) ?? all[0];
	// the part of the category that is on show; the first one, until another is chosen
	const [part, setPart] = useState(
		() =>
			entries?.find(
				({ label, section }) =>
					section === defaultSection && label === target,
			)?.tab,
	);
	const parts = current.tabs ?? [];
	const shown = parts.find((one) => one.id === part) ?? parts[0];

	const panelId = `${id}-panel`;
	const results = searchSettings(
		entries ?? [],
		query,
		(section) => all.find((one) => one.id === section)?.label ?? '',
	);
	const isSearching = query.trim() !== '';

	// the option that was asked for is brought in sight, once its category is drawn: one
	// that is read on demand takes some frames
	useEffect(() => {
		const label = found?.label ?? target;

		if (!open || label === undefined) return;

		let frame = 0;
		let tries = 0;
		const look = () => {
			const panel = document.getElementById(panelId);
			const option = [
				...(panel?.querySelectorAll<HTMLElement>('[data-setting]') ??
					[]),
			].find((element) => element.dataset.setting === label);

			if (!option) {
				if (++tries < FIND_FRAMES) frame = requestAnimationFrame(look);

				return;
			}

			for (const marked of panel?.querySelectorAll<HTMLElement>(
				'[data-found]',
			) ?? [])
				delete marked.dataset.found;
			option.scrollIntoView({ block: 'center' });
			option.dataset.found = '';
		};

		frame = requestAnimationFrame(look);

		return () => cancelAnimationFrame(frame);
	}, [found, open, panelId, target]);

	const choose = (section: string) => {
		setQuery('');
		setFound(null);
		setPart(undefined);
		setChosen(section);
	};
	const goTo = (entry: SettingsEntry | undefined) => {
		if (!entry) return;

		choose(entry.section);
		setPart(entry.tab);
		setFound({ label: entry.label });
	};
	const handleSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];

		if (step && results.length > 0) {
			event.preventDefault();
			setAt(Math.min(Math.max(at + step, 0), results.length - 1));
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			goTo(results[at]);
		}
		// first what is written goes, then the window
		if (event.key === 'Escape' && query) {
			event.preventDefault();
			event.stopPropagation();
			setQuery('');
		}
	};

	const applyByKey = (event: KeyboardEvent<HTMLDialogElement>) => {
		if (
			event.key.toLowerCase() !== 's' ||
			!(event.ctrlKey || event.metaKey) ||
			event.altKey ||
			event.shiftKey ||
			// a dialog over this one has its own
			(event.target as Element).closest('dialog') !== event.currentTarget
		)
			return;

		event.preventDefault();

		// what is still in a field is a change too: it is told as the focus leaves it
		const field = document.activeElement;

		if (field instanceof HTMLElement) {
			field.blur();
			field.focus();
		}
		if (!pending?.isApplying) pending?.onApply();
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		// what is written on a category is written in the search
		if (
			/^[\p{L}\p{N}]$/u.test(event.key) &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey
		) {
			search.current?.focus();

			return;
		}

		const container = event.currentTarget.closest('[role="tablist"]');
		// a column on a wide screen, a row on a narrow one: either pair of arrows moves
		const next =
			moveRovingFocus(event, {
				container,
				orientation: 'vertical',
				selector: TABS,
			}) ??
			moveRovingFocus(event, {
				container,
				orientation: 'horizontal',
				selector: TABS,
			});

		if (next?.dataset.section !== undefined) choose(next.dataset.section);
	};

	return (
		<Modal
			aria-labelledby={`${id}-title`}
			initialFocus={tab}
			onKeyDown={pending && applyByKey}
			onOpenChange={onOpenChange}
			open={open}
		>
			<div className={cx(styles.window, className)}>
				<div className={styles.sidebar}>
					<h2 className={styles.title} id={`${id}-title`}>
						{texts.title}
					</h2>
					{entries && (
						<Input
							aria-activedescendant={
								isSearching && results[at]
									? `${id}-result-${at}`
									: undefined
							}
							aria-controls={isSearching ? panelId : undefined}
							aria-label={texts.search}
							onChange={(event) => {
								setQuery(event.target.value);
								setAt(0);
							}}
							onKeyDown={handleSearchKey}
							placeholder={texts.search}
							ref={search}
							size='sm'
							type='search'
							value={query}
						/>
					)}
					<div
						aria-label={texts.sections}
						aria-orientation='vertical'
						className={styles.tabs}
						role='tablist'
					>
						{all.map((section, index) => (
							<Fragment key={section.id}>
								{section.group &&
									section.group !== all[index - 1]?.group && (
										<span
											aria-hidden
											className={styles.groupName}
										>
											{section.group}
										</span>
									)}
								<button
									aria-controls={panelId}
									aria-selected={
										section === current && !isSearching
									}
									className={styles.tab}
									data-section={section.id}
									id={`${id}-tab-${section.id}`}
									onClick={() => choose(section.id)}
									onKeyDown={handleKeyDown}
									ref={section === current ? tab : undefined}
									role='tab'
									tabIndex={section === current ? 0 : -1}
									type='button'
								>
									{section.tile ? (
										<IconTile
											color={section.tile}
											icon={section.icon}
										/>
									) : (
										<Icon name={section.icon} size='sm' />
									)}
									<span>{section.label}</span>
									<WaitingCount
										count={section.waiting?.size ?? 0}
										texts={texts}
									/>
								</button>
							</Fragment>
						))}
					</div>
				</div>

				<div className={styles.body}>
					{/* keyed: another category comes in afresh, from its top */}
					<ScrollArea
						aria-label={isSearching ? texts.results : undefined}
						aria-labelledby={
							isSearching ? undefined : `${id}-tab-${current.id}`
						}
						className={styles.panel}
						id={panelId}
						key={isSearching ? 'search' : current.id}
						role={isSearching ? 'region' : 'tabpanel'}
					>
						{isSearching ? (
							<Results
								at={at}
								id={id}
								onChoose={goTo}
								results={results}
								sections={all}
								texts={texts}
							/>
						) : (
							<div className={styles.pane}>
								<header className={styles.header}>
									<div className={styles.headerText}>
										<h3 className={styles.heading}>
											{current.label}
										</h3>
										{current.description && (
											<p className={styles.description}>
												{current.description}
											</p>
										)}
									</div>
									{current.onReset &&
										(current.changed?.size ?? 0) > 0 && (
											<Button
												icon='undo'
												onClick={current.onReset}
												size='sm'
												variant='outlined'
											>
												{texts.reset}
											</Button>
										)}
								</header>
								<SettingsMarks
									value={{
										changed:
											current.changed ?? NO_MARKS.changed,
										onReset: current.onResetOption,
										waiting:
											current.waiting ?? NO_MARKS.waiting,
										words,
									}}
								>
									{shown ? (
										<Tabs
											onValueChange={(next) => {
												setFound(null);
												setPart(next);
											}}
											value={shown.id}
										>
											<TabsList
												data-parts=''
												label={current.label}
											>
												{parts.map(
													({ id: own, label }) => (
														<Tab
															key={own}
															value={own}
														>
															{label}
															<WaitingCount
																count={
																	[
																		...(current.waiting?.values() ??
																			[]),
																	].filter(
																		({ tab }) =>
																			tab === own,
																	).length
																}
																texts={texts}
															/>
														</Tab>
													),
												)}
											</TabsList>
											<TabsPanel
												className={styles.part}
												value={shown.id}
											>
												<SettingsPart
													value={shown.label}
												>
													{shown.content}
												</SettingsPart>
											</TabsPanel>
										</Tabs>
									) : (
										<SettingsPart value={current.label}>
											{current.content}
										</SettingsPart>
									)}
								</SettingsMarks>
							</div>
						)}
					</ScrollArea>

					{pending ? (
						<PendingFoot
							onClose={() => onOpenChange(false)}
							pending={pending}
							texts={texts}
							words={words}
						/>
					) : (
						<div className={styles.footer}>
							<Button onClick={() => onOpenChange(false)}>
								{texts.done}
							</Button>
						</div>
					)}
				</div>

				<button
					aria-label={texts.close}
					title={texts.close}
					className={styles.close}
					onClick={() => onOpenChange(false)}
					type='button'
				>
					<Icon name='close' size='sm' />
				</button>
			</div>
		</Modal>
	);
};
