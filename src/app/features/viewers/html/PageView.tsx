import { Button, Icon, Input, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import {
	type KeyboardEvent as ReactKeyboardEvent,
	useDeferredValue,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import { openLink } from '../../browser/browser.store.ts';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configOf } from '../../../store/config.store.ts';
import { joinPath, parentOf, tidyPath } from '../../files/files.model.ts';
import { isKeyOf } from '../../shortcuts/keybindings.ts';
import { focusPaneAtom } from '../../workspace/workspace.store.ts';
import { BarTools } from '../shell/BarTools.tsx';
import {
	followDocumentAtom,
	stepDocumentAtom,
} from '../shell/document-trail.store.ts';
import { SheetPill } from '../shell/SheetPill.tsx';
import { ZOOM_STEP } from '../shell/view.model.ts';
import { ViewerNote } from '../shell/ViewerNote.tsx';
import { isPagePath, placeIn } from './page-trail.model.ts';
import { acquirePage, leaveAnchor, type PageHost } from './page.registry.ts';
import { onlinePagesAtom, rememberOnlineAtom } from './page.store.ts';
import styles from './PageView.module.css';

export interface PageViewProps {
	paneId: string;
	/** What it is called, for who cannot see it. */
	label: string;
	path: string;
	/** What the person has and did not save. */
	draft?: string;
}

/**
 * The shortcuts that work with the keyboard in a page. A page can say that a key was
 * pressed: none of these answers for the person, writes for them or changes a file.
 */
const PAGE_ACTIONS = [
	'closePane',
	'goToFile',
	'newTab',
	'nextAgent',
	'goToTab1',
	'goToTab2',
	'goToTab3',
	'goToTab4',
	'goToTab5',
	'goToTab6',
	'goToTab7',
	'goToTab8',
	'goToTab9',
	'nextTab',
	'nextTabAcross',
	'palette',
	'previousTab',
	'previousTabAcross',
	'quickOpen',
	'reopenTab',
	'goBack',
	'goForward',
	'settings',
	'starTab',
	'toggleAgents',
	'toggleBottomBar',
	'toggleData',
	'toggleFiles',
	'toggleGit',
	'toggleHttp',
	'toggleLeftBar',
	'toggleRightBar',
	'zoomPane',
] as const;

/** How often the file is looked at, in milliseconds. */
const LOOK = 2000;

/** The least and the most a page is drawn at. */
const ZOOM = { max: 4, min: 0.3 };

/**
 * An HTML file as a browser shows it: its scripts run, its links lead to other pages, and
 * it is kept apart from the app and from the network. What a link leads to that is not a
 * page opens in its own viewer; the web, in the browser of the person.
 *
 * @param props - page view props
 *
 * @returns page view
 */
export const PageView = ({ paneId, draft, label, path }: PageViewProps) => {
	const { page: texts, pdf: findTexts } = useAppTexts().viewers;
	const page = acquirePage(paneId, path);
	const state = useSyncExternalStore(
		(listener) => page.subscribe(listener),
		() => page.state,
	);
	const bindings = useAtomValue(configOf('keybindings'))?.keybindings ?? {};
	const online = useAtomValue(onlinePagesAtom);
	const remember = useSetAtom(rememberOnlineAtom);
	const followDocument = useSetAtom(followDocumentAtom);
	const stepDocument = useSetAtom(stepDocumentAtom);
	const focusPane = useSetAtom(focusPaneAtom);
	const place = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState('');
	const [chosen, setChosen] = useState(0);
	const [dismissed, setDismissed] = useState('');
	const sought = useDeferredValue(query);
	const { blocked, found, trail, zoom } = state;
	const here = trail.stops[trail.at];

	const setZoom = (step: -1 | 0 | 1) =>
		page.setZoom(
			step === 0
				? 1
				: Math.min(
						ZOOM.max,
						Math.max(ZOOM.min, zoom * ZOOM_STEP ** step),
					),
		);

	const openFile = (file: string, anchor: string) => {
		const line = /^L(?<line>\d+)/u.exec(anchor)?.groups?.line;

		leaveAnchor(file, anchor);
		followDocument({
			from: path,
			to: file,
			...(line && { line: Number(line) }),
		});
	};

	const follow = ({ isNew, url }: { isNew: boolean; url: string }) => {
		const inside = placeIn(url, page.base);

		if (inside) {
			if (isPagePath(inside.path) && !isNew)
				return page.follow(inside.place);
			if (!page.isAskedByPerson()) return;

			const isFolder =
				isPagePath(inside.path) && !/\.html?$/iu.test(inside.path);

			return openFile(
				joinPath(
					page.root,
					isFolder
						? `${inside.path.replace(/\/$/u, '')}/index.html`
						: inside.path,
				),
				inside.anchor,
			);
		}

		// what leaves the page is done only for who pressed it, and nothing of its own
		// folder leaves it
		if (url.startsWith(page.base) || !page.isAskedByPerson()) return;

		if (/^(?:https?|mailto):/iu.test(url)) return openLink(url);

		if (/^file:/iu.test(url)) {
			const { hash, host: machine, pathname } = new URL(url);
			const file = tidyPath(
				decodeURIComponent(pathname).replace(/^\/(?=[a-z]:)/iu, ''),
			);

			// to look at a file of another machine tells it who the person is
			if (machine || /^[/\\]{2}/u.test(file)) return;

			return openFile(file, hash.slice(1));
		}

		// in the preview a page has no folder: the one of its file is
		if (page.base.startsWith('blob:') && !/^[a-z][\d+\-.a-z]*:/iu.test(url))
			openFile(joinPath(parentOf(path), url.split('#')[0]), '');
	};

	const handleEnd = useEffectEvent((by: -1 | 1) =>
		stepDocument({ by, from: path }),
	);
	const handleLink = useEffectEvent(follow);
	const handleZoom = useEffectEvent(setZoom);
	const handleKey = useEffectEvent((event: KeyboardEvent) => {
		if (!PAGE_ACTIONS.some((action) => isKeyOf(bindings, action, event)))
			return;

		// what a shortcut does is done to the pane it was pressed in
		focusPane(paneId);
		place.current?.dispatchEvent(event);
	});
	const host = useEffectEvent((): PageHost => ({
		onEnd: (by) => handleEnd(by),
		onFocus: () => focusPane(paneId),
		onKey: (event) => handleKey(event),
		onLink: (link) => handleLink(link),
		onZoom: (step) => handleZoom(step),
		onFind: () => {
			field.current?.focus();
			field.current?.select();
		},
	}));
	const isAllowed = useEffectEvent(
		(file: string, stamp: string | null) =>
			stamp !== null &&
			online[joinPath(page.root, file).toLowerCase()] === stamp,
	);

	// how many times it was asked for again, after it was stopped
	const [asked, setAsked] = useState(0);
	const show = useEffectEvent(() => {
		if (place.current)
			page.show(place.current, host(), label, (file, stamp) =>
				isAllowed(file, stamp),
			);
	});

	// it is put there before it is painted, and taken before its place is gone: a page
	// that leaves the document would be loaded again
	useLayoutEffect(() => {
		show();

		return () => page.hide();
	}, [asked, label, page]);

	useEffect(() => page.setDraft(draft), [draft, page]);

	// what an agent writes is seen without asking
	useEffect(() => {
		const look = () => {
			if (!document.hidden) void page.refresh();
		};
		const timer = setInterval(look, LOOK);

		window.addEventListener('focus', look);

		return () => {
			clearInterval(timer);
			window.removeEventListener('focus', look);
		};
	}, [page]);

	const { place: where } = here ?? { place: '' };

	useEffect(() => {
		// told as it is typed, once it rests a moment: the page may be a long one
		const timer = setTimeout(() => page.find(sought, chosen), 120);

		return () => clearTimeout(timer);
	}, [chosen, page, sought, where]);

	const step = (by: -1 | 1) => setChosen(found.at + by);
	const allow = async (isOnline: boolean) => {
		const allowed = await page.setOnline(isOnline);

		if (allowed)
			remember({
				path: joinPath(page.root, allowed.file),
				stamp: allowed.stamp,
			});
	};
	const onKeyDown = (event: ReactKeyboardEvent) => {
		const isMain = event.ctrlKey || event.metaKey;

		if (event.altKey && event.key === 'ArrowLeft') page.step(-1);
		else if (event.altKey && event.key === 'ArrowRight') page.step(1);
		else if (event.altKey && event.key === 'Home') page.goHome();
		else if (event.key === 'F5') page.reload();
		else if (isMain && event.key.toLowerCase() === 'f') {
			field.current?.focus();
			field.current?.select();
		} else return;

		event.preventDefault();
		event.stopPropagation();
	};

	return (
		// the keys of a browser work wherever the keyboard is in it
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions
		<div
			className={styles.view}
			data-own-zoom
			data-page-view
			onKeyDown={onKeyDown}
			onMouseUp={(event) => {
				if (event.button !== 3 && event.button !== 4) return;

				event.preventDefault();
				page.step(event.button === 3 ? -1 : 1);
			}}
		>
			<BarTools>
				{page.isAway && here && (
					<span className={styles.where} title={here.place}>
						{here.title || decodeURI(here.place)}
					</span>
				)}
				{state.isOnline && (
					<Tooltip content={texts.isOnline} describes={false}>
						<Button
							aria-pressed
							icon='globe'
							iconOnly
							onClick={() => void allow(false)}
							size='sm'
							variant='ghost'
						>
							{texts.isOnline}
						</Button>
					</Tooltip>
				)}
				<Input
					aria-label={texts.find}
					className={styles.find}
					onChange={(event) => {
						setQuery(event.target.value);
						setChosen(0);
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter') {
							event.preventDefault();
							step(event.shiftKey ? -1 : 1);
						}
						if (event.key === 'Escape') setQuery('');
					}}
					placeholder={texts.find}
					ref={field}
					size='sm'
					type='search'
					value={query}
				/>
				{sought.trim() && (
					<>
						<span aria-live='polite' className={styles.count}>
							{findTexts.matches(found.at + 1, found.count)}
						</span>
						<Button
							disabled={found.count === 0}
							icon='chevron-up'
							iconOnly
							onClick={() => step(-1)}
							size='sm'
							variant='ghost'
						>
							{findTexts.findPrevious}
						</Button>
						<Button
							disabled={found.count === 0}
							icon='chevron-down'
							iconOnly
							onClick={() => step(1)}
							size='sm'
							variant='ghost'
						>
							{findTexts.findNext}
						</Button>
					</>
				)}
			</BarTools>
			{blocked.length > 0 &&
				!state.isOnline &&
				dismissed !== blocked.join(',') && (
					<div className={styles.notice} role='status'>
						<Icon name='shield' size='sm' />
						<span
							className={styles.said}
							title={blocked.join(', ')}
						>
							{texts.blocked(blocked[0], blocked.length - 1)}
						</span>
						<Tooltip content={texts.allowHint}>
							<Button
								onClick={() => void allow(true)}
								size='sm'
								variant='outlined'
							>
								{texts.allow}
							</Button>
						</Tooltip>
						<Button
							icon='close'
							iconOnly
							onClick={() => setDismissed(blocked.join(','))}
							size='sm'
							variant='ghost'
						>
							{texts.dismiss}
						</Button>
					</div>
				)}
			<div className={styles.stage}>
				{state.isLoading && (
					<div
						aria-label={texts.loading}
						className={styles.progress}
						role='progressbar'
					/>
				)}
				<div
					className={styles.place}
					data-shown={
						(state.isShown && state.status === 'ready') || undefined
					}
					ref={place}
				/>
				{state.status === 'missing' && (
					<div className={styles.over}>
						<ViewerNote
							action={
								trail.at > 0 && (
									<Button
										icon='arrow-left'
										onClick={() => page.step(-1)}
										size='sm'
										variant='outlined'
									>
										{texts.back}
									</Button>
								)
							}
							icon='file'
						>
							{texts.missing}
						</ViewerNote>
					</div>
				)}
				{state.status === 'stopped' && (
					<div className={styles.over}>
						<ViewerNote
							action={
								<Button
									icon='refresh'
									onClick={() =>
										setAsked((times) => times + 1)
									}
									size='sm'
									variant='outlined'
								>
									{texts.showAgain}
								</Button>
							}
							icon='shield'
						>
							{texts.stopped}
						</ViewerNote>
					</div>
				)}
				{state.status === 'error' && (
					<div className={styles.over}>
						<ViewerNote icon='alert-circle' isError>
							{state.error}
						</ViewerNote>
					</div>
				)}
				{zoom !== 1 && (
					<SheetPill
						onOwnSize={() => setZoom(0)}
						onZoom={setZoom}
						scale={zoom}
					/>
				)}
			</div>
		</div>
	);
};
