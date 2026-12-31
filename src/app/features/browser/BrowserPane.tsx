import { Button, EmptyState, Icon, Input, toast, Tooltip } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { type BrowserAction, type BrowserAsk } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import { type Pane } from '../workspace/tabs.model.ts';
import { updatePaneAtom } from '../workspace/workspace.store.ts';
import { ADDRESS_EVENT } from './browser.hook.ts';
import { addressOf, siteOf } from './browser.model.ts';
import {
	browserAvailableAtom,
	openOutside,
	pageAsksAtom,
	pageStatesAtom,
} from './browser.store.ts';
import { useClearPages } from './clear-pages.hook.ts';
import { usePagePlace } from './page-place.hook.ts';
import { PaneClose } from '../workspace/pane-close/PaneClose.tsx';
import styles from './BrowserPane.module.css';

/** The sizes a page is drawn in, as the keys go through them. */
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

const fail = (error: unknown) => toast(errorWords(error), { tone: 'danger' });

/** What a page asks for, over it. */
const AskBar = ({ ask }: { ask: BrowserAsk }) => {
	const texts = useAppTexts().browser;
	const setAsks = useSetAtom(pageAsksAtom);
	const answer = (isAllowed: boolean) => {
		setAsks((now) =>
			now.filter((one) => one.id !== ask.id || one.ask !== ask.ask),
		);
		void ipc().browser.answer(ask.id, ask.ask, isAllowed).catch(fail);
	};

	return (
		<div className={styles.ask} role='alert'>
			<p>
				<Icon name='shield' size='sm' />
				<span>
					{ask.kind === 'download'
						? texts.askFile(ask.origin, ask.file)
						: texts.ask(ask.origin, texts.asks[ask.kind])}
				</span>
			</p>
			<Button onClick={() => answer(false)} size='sm' variant='outlined'>
				{texts.deny}
			</Button>
			<Button onClick={() => answer(true)} size='sm'>
				{ask.kind === 'download' ? texts.download : texts.allow}
			</Button>
		</div>
	);
};

export interface BrowserPaneProps {
	/** Whether it has the keyboard. */
	isActive: boolean;
	pane: Pane;
}

/**
 * A page of the web in a pane, with what goes along it. The page is a view of the system
 * over the pane, with a session of its own: it is given nothing of the app.
 *
 * @param props - browser pane props
 *
 * @returns browser pane
 */
export const BrowserPane = ({ isActive, pane }: BrowserPaneProps) => {
	const texts = useAppTexts().browser;
	const clear = useClearPages();
	const isAvailable = useAtomValue(browserAvailableAtom);
	const state = useAtomValue(pageStatesAtom).get(pane.id);
	const updatePane = useSetAtom(updatePaneAtom);
	const [asks] = useAtom(pageAsksAtom);
	const [draft, setDraft] = useState<string>();
	const [isWrong, setWrong] = useState(false);
	const host = useRef<HTMLDivElement>(null);
	const address = useRef<HTMLInputElement>(null);
	const { id } = pane;
	const url = pane.url ?? '';
	const hasPage = isAvailable && url !== '';
	const error = state?.error;
	const [isOpen, setOpen] = useState(false);
	const picture = usePagePlace(id, host, isOpen && hasPage && !error);
	const zoom = state?.zoom ?? 1;
	const act = (action: BrowserAction) =>
		void ipc().browser.do(id, action).catch(fail);

	const first = useRef(url);

	// it is opened once, where it was; what it does after is told
	useEffect(() => {
		if (!hasPage) return;

		let isLeft = false;

		void ipc()
			.browser.open(id, first.current)
			// one that is not there yet is put nowhere
			.then(() => !isLeft && setOpen(true))
			.catch(fail);

		return () => {
			isLeft = true;
			setOpen(false);
		};
	}, [hasPage, id]);

	useEffect(() => {
		const goToAddress = (event: Event) => {
			if ((event as CustomEvent<string>).detail !== id) return;

			address.current?.focus();
			address.current?.select();
		};

		globalThis.addEventListener(ADDRESS_EVENT, goToAddress);

		return () => globalThis.removeEventListener(ADDRESS_EVENT, goToAddress);
	}, [id]);

	// one with no page yet waits for its address
	useEffect(() => {
		if (isActive && url === '') address.current?.focus();
	}, [isActive, url]);

	const go = (written: string) => {
		const next = addressOf(written);

		setWrong(!next);
		if (!next) return;

		setDraft(undefined);
		if (hasPage) void ipc().browser.go(id, next).catch(fail);
		else first.current = next;
		updatePane({
			change: { title: siteOf(next), url: next },
			paneId: id,
		});
		if (hasPage) act('focus');
	};
	const zoomTo = (next: number) =>
		void ipc().browser.zoom(id, next).catch(fail);
	const step = (by: -1 | 1) =>
		zoomTo(
			(by > 0
				? ZOOMS.find((one) => one > zoom + 0.01)
				: ZOOMS.findLast((one) => one < zoom - 0.01)) ?? zoom,
		);
	const menu = (): MenuItem[] => [
		{
			id: 'outside',
			disabled: !url,
			icon: MENU_ICONS.browse,
			label: texts.openOutside,
			onSelect: () => openOutside(url),
		},
		{
			id: 'copy',
			disabled: !url,
			icon: MENU_ICONS.copyLink,
			label: texts.copyLink,
			onSelect: () => void navigator.clipboard.writeText(url),
		},
		{ type: 'separator' },
		{
			id: 'find',
			disabled: !hasPage,
			hint: 'Ctrl+F',
			icon: MENU_ICONS.find,
			label: texts.find,
			onSelect: () => act('find'),
		},
		{
			id: 'zoom-in',
			disabled: !hasPage,
			icon: MENU_ICONS.zoomIn,
			label: texts.zoomIn,
			onSelect: () => step(1),
		},
		{
			id: 'zoom-out',
			disabled: !hasPage,
			icon: MENU_ICONS.zoomOut,
			label: texts.zoomOut,
			onSelect: () => step(-1),
		},
		{ type: 'separator' },
		{
			id: 'tools',
			disabled: !hasPage,
			hint: 'F12',
			icon: MENU_ICONS.source,
			label: texts.tools,
			onSelect: () => act('tools'),
		},
		{
			id: 'clear',
			icon: MENU_ICONS.clear,
			label: texts.clear,
			onSelect: () => void clear(),
		},
	];
	const own = asks.filter((ask) => ask.id === id);

	return (
		<div className={styles.pane}>
			<div className={styles.bar}>
				<Button
					disabled={!state?.canGoBack}
					icon='arrow-left'
					iconOnly
					onClick={() => act('back')}
					size='sm'
					variant='ghost'
				>
					{texts.back}
				</Button>
				<Button
					className={styles.wide}
					disabled={!state?.canGoForward}
					icon='arrow-right'
					iconOnly
					onClick={() => act('forward')}
					size='sm'
					variant='ghost'
				>
					{texts.forward}
				</Button>
				<Button
					disabled={!hasPage}
					icon={state?.isLoading ? 'close' : 'refresh'}
					iconOnly
					onClick={() => act(state?.isLoading ? 'stop' : 'reload')}
					size='sm'
					variant='ghost'
				>
					{state?.isLoading ? texts.stop : texts.reload}
				</Button>
				<form
					className={styles.address}
					onSubmit={(event) => {
						event.preventDefault();
						go(address.current?.value ?? '');
					}}
				>
					<Input
						aria-invalid={isWrong || undefined}
						aria-label={texts.address}
						autoCapitalize='off'
						onBlur={() => {
							setDraft(undefined);
							setWrong(false);
						}}
						onChange={(event) => {
							setDraft(event.target.value);
							setWrong(false);
						}}
						onFocus={(event) => event.currentTarget.select()}
						onKeyDown={(event) => {
							if (event.key !== 'Escape') return;

							setDraft(undefined);
							setWrong(false);
							if (hasPage) act('focus');
						}}
						placeholder={texts.addressHint}
						ref={address}
						size='sm'
						spellCheck={false}
						value={draft ?? url}
					/>
				</form>
				{Math.abs(zoom - 1) > 0.01 && (
					<Tooltip content={texts.zoomReset} describes={false}>
						<Button
							onClick={() => zoomTo(1)}
							size='sm'
							variant='ghost'
						>
							{`${Math.round(zoom * 100)}%`}
						</Button>
					</Tooltip>
				)}
				<Button
					aria-haspopup='menu'
					icon='more'
					iconOnly
					onClick={(event) =>
						showMenu(event.currentTarget, menu(), {
							label: texts.more,
						})
					}
					size='sm'
					variant='ghost'
				>
					{texts.more}
				</Button>
				<PaneClose />
			</div>
			{isWrong && (
				<p className={styles.wrong} role='alert'>
					{texts.notAddress}
				</p>
			)}
			{own.map((ask) => (
				<AskBar ask={ask} key={ask.ask} />
			))}
			<div className={styles.host} data-page-host ref={host}>
				{isAvailable && !url ? (
					<EmptyState icon='globe' title={texts.empty}>
						{texts.emptyHint}
					</EmptyState>
				) : isAvailable && error ? (
					<EmptyState
						action={
							<Button
								onClick={() => {
									if (error === 'ended')
										void ipc()
											.browser.close(id)
											.then(() =>
												ipc().browser.open(id, url),
											)
											.catch(fail);
									else
										void ipc()
											.browser.go(id, url)
											.catch(fail);
								}}
							>
								{texts.retry}
							</Button>
						}
						icon='alert-triangle'
						title={texts.errors[error]}
					>
						{siteOf(state.url)}
					</EmptyState>
				) : isAvailable ? (
					picture && <img alt='' src={picture} />
				) : (
					<EmptyState
						action={
							url && (
								<Button onClick={() => openOutside(url)}>
									{texts.openOutside}
								</Button>
							)
						}
						icon='globe'
						title={texts.unavailable}
					/>
				)}
			</div>
		</div>
	);
};
