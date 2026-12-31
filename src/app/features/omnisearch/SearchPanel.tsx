import { Icon, Kbd, useGlassBacking, VisuallyHidden } from '#libs/ui-core';
import { useAtom, useSetAtom } from 'jotai';
import {
	type KeyboardEvent,
	type RefObject,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { MoreRow } from '../lists/MoreRow.tsx';
import {
	groupSections,
	HARNESS_COMMAND,
	isWithin,
	type ItemKind,
	nextScope,
	PER_SCOPE,
	PER_SECTION,
	PREFIXES,
	rank,
	type Ranked,
	readQuery,
	rememberItem,
	type Scope,
	SCOPES,
	type SearchItem,
	type SearchSection,
	startSections,
	TEXT_FROM,
} from './omnisearch.model.ts';
import { searchAtom, searchRecentsAtom } from './omnisearch.store.ts';
import { ResultRow } from './ResultRow.tsx';
import { useSearchContents } from './search-contents.hook.tsx';
import { useSearchItems } from './search-items.hook.tsx';
import styles from './Omnisearch.module.css';

/** How many frames the field tries to take the keyboard: longer than a dialog leaves. */
const TRIES = 60;

/** What is offered to who has not typed anything. */
const SUGGESTED = ['split', 'http:new', 'settings'] as const;

/** The least room between the results and the edge of the window, in pixels. */
const EDGE = 8;

/** The width of the results when the bar is narrower, in pixels. */
const WIDTH = 736;

interface Place {
	left: number;
	top: number;
	width: number;
}

/** Over its trigger, as wide as the results need, inside the window. */
const placeOver = (trigger: HTMLElement): Place => {
	const { left, top, width } = trigger.getBoundingClientRect();
	const room = window.innerWidth - EDGE * 2;
	const wide = Math.min(Math.max(width, WIDTH), room);

	return {
		top,
		width: wide,
		left: Math.min(
			Math.max(left + width / 2 - wide / 2, EDGE),
			window.innerWidth - EDGE - wide,
		),
	};
};

export interface SearchPanelProps {
	scope: Scope;
	/** The search at rest: this opens over it. */
	trigger: RefObject<HTMLElement | null>;
}

/**
 * The search while it is open: the field, what it is narrowed to, and what it finds,
 * under headings. The keyboard never leaves the field; closed, it goes back to where
 * it was.
 *
 * @param props - search panel props
 *
 * @returns search panel
 */
export const SearchPanel = ({ scope: chosen, trigger }: SearchPanelProps) => {
	const texts = useAppTexts();
	const { search } = texts;
	const setScope = useSetAtom(searchAtom);
	const [recent, setRecent] = useAtom(searchRecentsAtom);
	const [typed, setTyped] = useState('');
	// a list one of the commands opened: the search stays in it
	const [only, setOnly] = useState<ItemKind>();
	const [seen, setSeen] = useState(chosen);
	const [activeId, setActiveId] = useState<string | null>(null);
	// how many results are on show once it is narrowed: more as their end comes near
	const [limit, setLimit] = useState(PER_SCOPE);
	const [place, setPlace] = useState<Place>();
	// what had the keyboard before the field took it
	const [previous] = useState(() => document.activeElement);
	const panel = useRef<HTMLDivElement>(null);

	useGlassBacking(panel);
	const id = useId();

	// a shortcut took it to another filter: it leaves the list it was in
	if (seen !== chosen) {
		setSeen(chosen);
		setOnly(undefined);
		setActiveId(null);
		setLimit(PER_SCOPE);
	}

	const { isHelp = false, kind: asked, text } = readQuery(typed);
	const kind = asked ?? only;
	const scope = asked ? 'agents' : only ? 'commands' : chosen;
	const items = useSearchItems();
	const contents = useSearchContents(
		kind || isHelp ? '' : text,
		scope,
		recent,
		// one more than are on show tells that there are more
		scope === 'all' ? PER_SCOPE : limit + 1,
	);

	const narrow = (next: Scope) => {
		setScope(next);
		setOnly(undefined);
		setActiveId(null);
		setLimit(PER_SCOPE);
	};

	const type = (value: string) => {
		const { kind: only, scope: asked } = readQuery(value);

		setActiveId(null);
		setLimit(PER_SCOPE);

		// a prefix is of the filter, not of the text; `/` is written as commands are
		if (asked && !only) {
			narrow(asked);
			setTyped(value.trimStart().slice(1).trimStart());
		} else setTyped(value);
	};

	const more = (
		of: Partial<SearchItem> &
			Pick<SearchItem, 'id' | 'label' | 'run' | 'scope'>,
	): SearchItem => ({
		action: search.actions.show,
		keepsOpen: true,
		kind: 'more',
		...of,
	});

	const sections = ((): SearchSection[] => {
		if (isHelp)
			return [
				{
					id: 'help',
					hidden: 0,
					items: [
						...SCOPES.flatMap((name) => {
							const prefix = PREFIXES[name];

							return prefix && name in search.helpOn
								? [
										[
											prefix,
											search.helpOn[
												name as keyof typeof search.helpOn
											],
										] as const,
									]
								: [];
						}),
						[
							HARNESS_COMMAND,
							search.helpOn.harnessCommands,
						] as const,
					].map(([prefix, label]) =>
						more({
							id: `help:${prefix}`,
							label,
							leading: <Kbd>{prefix}</Kbd>,
							scope: 'commands',
							run: () => type(prefix),
						}),
					),
				},
			];

		if (scope === 'all' && !text)
			return startSections(
				[...items, ...contents.recentFiles],
				recent,
				SUGGESTED,
			);

		// names of files are written with either bar
		const byPath = text.replaceAll('\\', '/');
		const found: Ranked[] = [
			...rank(
				items.filter((item) => isWithin(item, scope, kind, text)),
				text,
				recent,
			),
			...rank(contents.files, byPath, recent),
			...rank(contents.git, text, recent),
		].toSorted((one, other) => other.score - one.score);
		// what is written somewhere goes last, as it was found
		const written = contents.text.map((item) => ({ item, score: -1 }));

		return groupSections(
			[...found, ...written],
			scope === 'all' ? PER_SECTION : limit,
		);
	})();

	const canLookInside =
		scope === 'all' && text.length >= TEXT_FROM && contents.hasFolder;
	const groups = sections.map((section) => ({
		...section,
		items: [
			...section.items,
			...(section.hidden > 0 && scope === 'all'
				? [
						more({
							id: `more:${section.id}`,
							scope: section.id as SearchItem['scope'],
							label: search.seeMore(
								// the files are counted up to as many as are shown
								section.items.length + section.hidden >=
									PER_SCOPE
									? `${section.hidden}+`
									: String(section.hidden),
								search.scopes[section.id as Scope],
							),
							run: () => narrow(section.id as Scope),
						}),
					]
				: []),
		],
	}));
	const inside = canLookInside
		? more({
				id: 'more:inside',
				detail: `“${text}”`,
				icon: 'search',
				label: search.insideFiles,
				scope: 'text',
				run: () => narrow('text'),
			})
		: null;
	const rows = [
		...groups.flatMap((group) => group.items),
		...(inside ? [inside] : []),
	];
	const count = rows.filter((item) => item.kind !== 'more').length;
	const active =
		rows.find((item) => item.id === activeId) ??
		rows.find((item) => !item.disabled) ??
		rows.at(0);
	const at = active ? rows.indexOf(active) : -1;
	// narrowed, the rest comes as the end of what is on show does
	const isCut = scope !== 'all' && sections.some(({ hidden }) => hidden > 0);
	const hasMore = isCut || contents.rest.hasMore;
	const showMore = () => {
		if (isCut) setLimit(limit + PER_SCOPE);
		else contents.rest.more();
	};
	const optionId = (item: SearchItem) => `${id}-option-${item.id}`;

	// the row the keys are on stays when something else is found over it
	if (active && active.id !== activeId && !contents.isLooking)
		setActiveId(active.id);

	const close = () => {
		setScope(null);
		if (previous instanceof HTMLElement && previous.isConnected)
			previous.focus();
	};

	const choose = (item: SearchItem | undefined, isAlternative = false) => {
		if (!item || item.disabled) return;
		if (item.keepsOpen) return item.run();

		const { opens } = item;

		if (opens) {
			setOnly(opens);
			setTyped('');

			// it starts on the one in use, so nothing changes until the keys move
			return setActiveId(
				items.find(
					({ isCurrent, kind: of }) => of === opens && isCurrent,
				)?.id ?? null,
			);
		}

		const { alternative } = item;

		setRecent((ids) => rememberItem(ids, item));
		// the keyboard goes back first: what opens next may take it, and give it back
		close();
		if (isAlternative && alternative) alternative.run();
		else item.run();
	};

	const remove = (item: SearchItem) => {
		// the keys go on from the one after it
		setActiveId((rows[rows.indexOf(item) + 1] ?? rows.at(-2))?.id ?? null);
		item.remove?.run();
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		// a letter that is being composed is not a command
		if (event.nativeEvent.isComposing) return;

		const step = (to: number) => {
			event.preventDefault();
			if (rows.length > 0)
				setActiveId(rows[(to + rows.length) % rows.length].id);
		};

		switch (event.key) {
			case 'ArrowDown': {
				// the last one so far is not the end
				if (hasMore && at === rows.length - 1) {
					event.preventDefault();

					return showMore();
				}

				return step(at + 1);
			}

			case 'ArrowUp': {
				return step(at - 1);
			}

			case 'Backspace': {
				if (!typed && (only || scope !== 'all')) narrow('all');

				return;
			}

			case 'Enter': {
				event.preventDefault();

				return choose(active, event.ctrlKey || event.metaKey);
			}

			case 'Delete': {
				const { selectionStart, value } = event.currentTarget;

				// with something after the caret, it is of the text
				if (!active?.remove || selectionStart !== value.length) return;

				event.preventDefault();

				return remove(active);
			}

			case 'Escape': {
				event.preventDefault();
				event.stopPropagation();

				return close();
			}

			case 'PageDown': {
				return step(Math.min(at + PER_SECTION, rows.length - 1));
			}

			case 'PageUp': {
				return step(Math.max(at - PER_SECTION, 0));
			}

			case 'Tab': {
				event.preventDefault();

				return narrow(nextScope(scope, event.shiftKey ? -1 : 1));
			}

			// no default
		}
	};

	// what would open over it stays away while it is there
	useLayoutEffect(() => {
		const root = document.documentElement;

		root.dataset.searching = '';

		return () => {
			delete root.dataset.searching;
		};
	}, []);

	useLayoutEffect(() => {
		const measure = () => {
			if (trigger.current) setPlace(placeOver(trigger.current));
		};

		measure();
		window.addEventListener('resize', measure);

		return () => window.removeEventListener('resize', measure);
	}, [trigger]);

	// opened while a dialog leaves, the field cannot take the keyboard yet
	useEffect(() => {
		let left = TRIES;
		let frame = requestAnimationFrame(function take() {
			const input = panel.current?.querySelector('input');

			if (!input || input === document.activeElement) return;

			input.focus();
			left -= 1;
			if (left > 0) frame = requestAnimationFrame(take);
		});

		return () => cancelAnimationFrame(frame);
	}, []);

	useEffect(() => {
		const handlePress = (event: PointerEvent) => {
			if (
				event.target instanceof Node &&
				!panel.current?.contains(event.target)
			)
				setScope(null);
		};

		document.addEventListener('pointerdown', handlePress, true);

		return () =>
			document.removeEventListener('pointerdown', handlePress, true);
	}, [setScope]);

	const tryActive = useEffectEvent(() => active?.tryOn?.());
	const triedId = kind && active?.tryOn && active.id;

	// what the keys are on is seen on the app, and undone on the way out
	useEffect(() => (triedId ? tryActive() : undefined), [triedId]);

	const shownId = active && optionId(active);

	useEffect(() => {
		if (shownId)
			document
				.getElementById(shownId)
				?.scrollIntoView({ block: 'nearest' });
	}, [shownId]);

	const note = (() => {
		if (rows.length > 0) return null;
		if (contents.isLooking || contents.rest.isLoading)
			return search.looking;
		if (!contents.hasFolder && (scope === 'files' || scope === 'text'))
			return search.noFolder;
		if (scope === 'text' && text.length < TEXT_FROM)
			return search.typeMore(TEXT_FROM);

		if (scope === 'recent' && !text) return search.noRecent;

		return search.empty(text || search.scopes[scope]);
	})();
	const headings: Record<SearchSection['id'], string> = {
		...search.scopes,
		help: search.help,
		recent: search.recent,
		suggested: search.suggested,
	};

	return createPortal(
		<div
			aria-label={texts.quick.open}
			className={styles.panel}
			data-omnisearch=''
			ref={panel}
			role='search'
			// it is measured before it is painted: hidden until then, the field would
			// not take the keyboard
			style={
				place && {
					inlineSize: place.width,
					insetBlockStart: place.top,
					insetInlineStart: place.left,
				}
			}
		>
			<div className={styles.field}>
				<Icon className={styles.glass} name='search' />
				<input
					aria-activedescendant={shownId}
					aria-autocomplete='list'
					aria-controls={`${id}-list`}
					aria-expanded
					aria-label={search.label}
					autoComplete='off'
					// eslint-disable-next-line jsx-a11y/no-autofocus
					autoFocus
					className={styles.input}
					onChange={(event) => type(event.target.value)}
					onKeyDown={handleKeyDown}
					placeholder={texts.quick.placeholder}
					role='combobox'
					spellCheck={false}
					type='text'
					value={typed}
				/>
			</div>

			<div aria-label={search.aim} className={styles.chips} role='group'>
				{SCOPES.map((name) => (
					<button
						aria-pressed={name === scope}
						className={styles.chip}
						key={name}
						onClick={() => narrow(name)}
						onMouseDown={(event) => event.preventDefault()}
						tabIndex={-1}
						title={PREFIXES[name]}
						type='button'
					>
						{search.scopes[name]}
						{PREFIXES[name] && (
							<span aria-hidden className={styles.prefix}>
								{PREFIXES[name]}
							</span>
						)}
					</button>
				))}
			</div>

			<div
				aria-label={search.label}
				className={styles.list}
				id={`${id}-list`}
				role='listbox'
			>
				{groups.map((group) => (
					<ul
						aria-label={headings[group.id]}
						className={styles.group}
						key={group.id}
						role='group'
					>
						<li
							aria-hidden
							className={styles.heading}
							role='presentation'
						>
							{headings[group.id]}
						</li>
						{group.items.map((item) => (
							<ResultRow
								id={optionId(item)}
								isActive={item === active}
								item={item}
								key={item.id}
								onChoose={(isAlternative) =>
									choose(item, isAlternative)
								}
								onPoint={() => setActiveId(item.id)}
								onRemove={() => remove(item)}
								query={isHelp ? '' : text}
							/>
						))}
					</ul>
				))}
				{inside && (
					<ul className={styles.group} role='presentation'>
						<ResultRow
							id={optionId(inside)}
							isActive={inside === active}
							item={inside}
							onChoose={() => choose(inside)}
							onPoint={() => setActiveId(inside.id)}
							query=''
						/>
					</ul>
				)}
				{hasMore && (
					<div
						// the keyboard stays in the field
						onMouseDown={(event) => event.preventDefault()}
						role='presentation'
					>
						<MoreRow
							// a part of the files may have nothing: it goes on all the same
							count={rows.length + contents.rest.parts}
							isLoading={contents.rest.isLoading}
							onMore={showMore}
						/>
					</div>
				)}
			</div>
			{note && <p className={styles.note}>{note}</p>}
			<VisuallyHidden role='status'>
				{text ? search.count(count) : ''}
			</VisuallyHidden>

			<div aria-hidden className={styles.footer}>
				{active && !active.disabled && (
					<span className={styles.hint}>
						<Kbd>Enter</Kbd> {active.action}
					</span>
				)}
				{active?.alternative && (
					<span className={styles.hint}>
						<Kbd>Ctrl+Enter</Kbd> {active.alternative.label}
					</span>
				)}
				{active?.remove && (
					<span className={styles.hint}>
						<Kbd>{search.deleteKey}</Kbd> {active.remove.label}
					</span>
				)}
				<span className={styles.hint}>
					<Kbd>Tab</Kbd> {search.filter}
				</span>
				<span className={styles.hint}>
					<Kbd>?</Kbd> {search.prefixes}
				</span>
				<span className={styles.hint}>
					<Kbd>Esc</Kbd> {search.close}
				</span>
			</div>
		</div>,
		document.body,
	);
};
