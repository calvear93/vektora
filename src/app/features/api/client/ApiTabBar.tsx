import { Icon, useDialogs } from '#libs/ui-core';
import { useSetAtom, useStore } from 'jotai';
import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useRef,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { methodLabel } from './method.model.ts';
import { type Ghost, liftGhost } from '../../drag/drag-ghost.ts';
import { pressToDrag } from '../../drag/drag-press.ts';
import { SLIDES, useSlide } from '../../drag/slide.hook.ts';
import { nameOf } from '../../files/files.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { type HttpEntry } from '../../viewers/http/http.model.ts';
import { apiFilesAtom, isChanged } from './api-files.store.ts';
import { changeOpenAtom, closeApiTabsAtom } from './api.store.ts';
import {
	activeTab,
	type ApiOpen,
	type ApiTab,
	moveTab,
} from './api-tabs.model.ts';
import { type RequestActions } from './request-actions.hook.ts';
import styles from './ApiClient.module.css';

export interface ApiTabBarProps {
	actions: RequestActions;
	open: ApiOpen;
	paneId: string;
	/** Whether the file of a tab has changes that are not saved. */
	isDirty: (tab: ApiTab) => boolean;
	/** The request a tab shows; nothing while its file is read, or once it is gone. */
	requestOf: (tab: ApiTab) => { entry: HttpEntry; index: number } | undefined;
}

/**
 * What is open in the client, each with its method and its name. They are dragged to
 * put them in order, closed with the middle button, and gone through with the arrows.
 *
 * @param props - api tab bar props
 *
 * @returns tabs of the client
 */
export const ApiTabBar = ({
	actions,
	isDirty,
	open,
	paneId,
	requestOf,
}: ApiTabBarProps) => {
	const app = useAppTexts();
	const texts = app.api;
	const dialogs = useDialogs();
	const store = useStore();
	const change = useSetAtom(changeOpenAtom);
	const closeTabs = useSetAtom(closeApiTabsAtom);
	const list = useRef<HTMLDivElement>(null);
	const active = activeTab(open);

	useSlide(list, open.tabs.map(({ id }) => id).join('\n'));

	// the one that was gone to is brought into sight
	useEffect(() => {
		if (active)
			list.current
				?.querySelector(`[data-tab="${CSS.escape(active.id)}"]`)
				?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}, [active]);

	const show = (id: string) =>
		change({ change: (held) => ({ ...held, activeId: id }), paneId });
	const nameOfTab = (tab: ApiTab) =>
		tab.kind === 'request'
			? (requestOf(tab)?.entry.name ?? (tab.name || nameOf(tab.path)))
			: nameOf(tab.path);

	/** Closes some; what is not saved of the files nothing else shows is asked about. */
	const close = async (ids: readonly string[]) => {
		const files = store.get(apiFilesAtom);
		const left = new Set(
			open.tabs
				.filter(({ id }) => !ids.includes(id))
				.map(({ path }) => path),
		);
		const lost = [
			...new Set(
				open.tabs
					.filter(
						({ id, path }) =>
							ids.includes(id) &&
							!left.has(path) &&
							isChanged(files[path]),
					)
					.map(({ path }) => nameOf(path)),
			),
		];

		if (
			lost.length > 0 &&
			!(await dialogs.confirm({
				confirmLabel: texts.discard,
				message: texts.discardMessage,
				icon: 'trash',
				title: app.viewers.discardOf(lost.join(', ')),
				tone: 'danger',
			}))
		)
			return;

		closeTabs({ ids, paneId });
	};

	const menuOf = (tab: ApiTab): MenuItem[] => {
		const at = requestOf(tab);
		const others = open.tabs.filter(({ id }) => id !== tab.id);

		return [
			...(at
				? ([
						{
							id: 'rename',
							icon: MENU_ICONS.rename,
							label: app.http.list.rename,
							onSelect: () =>
								void actions.rename({
									index: at.index,
									path: tab.path,
								}),
						},
					] satisfies MenuItem[])
				: []),
			...(isDirty(tab)
				? ([
						{
							id: 'save',
							icon: MENU_ICONS.save,
							label: texts.saveOf(nameOf(tab.path)),
							onSelect: () => void actions.save(tab.path),
						},
					] satisfies MenuItem[])
				: []),
			...(at
				? ([
						{ type: 'separator' },
						{
							id: 'send',
							icon: MENU_ICONS.send,
							label: app.http.send,
							onSelect: () =>
								void actions.send({
									index: at.index,
									path: tab.path,
									tabId: tab.id,
								}),
						},
					] satisfies MenuItem[])
				: []),
			...(at || isDirty(tab)
				? ([{ type: 'separator' }] satisfies MenuItem[])
				: []),
			{
				id: 'close',
				icon: MENU_ICONS.close,
				label: texts.close,
				onSelect: () => void close([tab.id]),
			},
			...(others.length > 0
				? ([
						{
							id: 'others',
							icon: MENU_ICONS.closeOthers,
							label: texts.closeOthers,
							onSelect: () =>
								void close(others.map(({ id }) => id)),
						},
					] satisfies MenuItem[])
				: []),
		];
	};
	const drag = (tab: ApiTab, event: PointerEvent<HTMLElement>) => {
		const root = list.current;

		if (!root) return;

		const element = event.currentTarget;
		let ghost: Ghost;

		pressToDrag(event, root, {
			onStart: ({ clientX: x, clientY: y }) => {
				ghost = liftGhost(element, { x, y });
				element.dataset.lifted = '';
			},
			onMove: ({ clientX: x, clientY: y }) => {
				ghost.move({ x, y });

				const others = [
					...root.querySelectorAll<HTMLElement>('[data-tab]'),
				].filter((other) => other !== element);
				const before = others.filter((other) => {
					const { left, width } = other.getBoundingClientRect();

					return left + width / 2 < x;
				}).length;

				change({
					change: (held) =>
						held.tabs.findIndex(({ id }) => id === tab.id) ===
						before
							? held
							: moveTab(held, tab.id, before),
					paneId,
				});
			},
			onEnd: () =>
				ghost.land(element, () => {
					delete element.dataset.lifted;
				}),
		});
	};

	const handleKeys = (event: KeyboardEvent, tab: ApiTab) => {
		const at = open.tabs.indexOf(tab);
		const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];

		if (event.key === 'Delete') {
			event.preventDefault();
			void close([tab.id]);

			return;
		}
		if (!step) return;

		event.preventDefault();

		const next = open.tabs.at((at + step) % open.tabs.length);

		if (!next) return;

		show(next.id);
		requestAnimationFrame(() =>
			list.current
				?.querySelector<HTMLElement>(
					`[data-tab="${CSS.escape(next.id)}"] [role="tab"]`,
				)
				?.focus(),
		);
	};

	return (
		<div
			aria-label={texts.client}
			className={styles.tabs}
			ref={list}
			role='tablist'
		>
			{open.tabs.map((tab) => {
				const request = requestOf(tab)?.entry;
				const isActive = tab.id === active?.id;
				const name = nameOfTab(tab);
				const dirty = isDirty(tab);

				return (
					<div
						className={styles.tab}
						data-active={isActive || undefined}
						data-dirty={dirty || undefined}
						data-preview={tab.isPreview || undefined}
						data-tab={tab.id}
						key={tab.id}
						role='presentation'
						{...{ [SLIDES]: tab.id }}
						onAuxClick={(event) => {
							if (event.button === 1) void close([tab.id]);
						}}
						onContextMenu={(event) => {
							event.stopPropagation();
							showMenu(event, menuOf(tab), {
								label: name,
							});
						}}
						onMouseDown={(event) => {
							// the middle button closes: it does not start to scroll
							if (event.button === 1) event.preventDefault();
						}}
						onPointerDown={(event) => drag(tab, event)}
					>
						<button
							aria-selected={isActive}
							className={styles.tabName}
							onClick={() => show(tab.id)}
							onDoubleClick={() =>
								change({
									change: (held) => ({
										...held,
										tabs: held.tabs.map((one) =>
											one.id === tab.id
												? {
														...one,
														isPreview: undefined,
													}
												: one,
										),
									}),
									paneId,
								})
							}
							onKeyDown={(event) => handleKeys(event, tab)}
							role='tab'
							tabIndex={isActive ? 0 : -1}
							title={`${name}\n${nameOf(tab.path)}`}
							type='button'
						>
							{request ? (
								<span
									className={styles.method}
									data-method={request.method}
								>
									{methodLabel(request.method)}
								</span>
							) : (
								<Icon
									name={
										tab.kind === 'run'
											? 'play'
											: 'file-code'
									}
									size='sm'
								/>
							)}
							<span className={styles.cut}>{name}</span>
							{dirty && (
								<span className={styles.unsaved}>
									<span className={styles.unseen}>
										{texts.unsaved}
									</span>
								</span>
							)}
						</button>
						<button
							aria-label={`${texts.close}: ${name}`}
							title={texts.close}
							className={styles.tabClose}
							onClick={() => void close([tab.id])}
							onPointerDown={(event) => event.stopPropagation()}
							tabIndex={-1}
							type='button'
						>
							<Icon name='close' size='sm' />
						</button>
					</div>
				);
			})}
		</div>
	);
};
