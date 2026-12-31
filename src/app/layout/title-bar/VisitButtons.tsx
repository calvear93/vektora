import { Button, type IconName, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { type MouseEvent } from 'react';
import { FileIcon } from '../../features/file-icon/FileIcon.tsx';
import { nameOf } from '../../features/files/files.model.ts';
import { type MenuItem, showMenu } from '../../features/menus/menu.model.ts';
import { shortcutLabel } from '../../features/shortcuts/keybindings.ts';
import { type Visit } from '../../features/visits/visits.model.ts';
import {
	goToVisitAtom,
	stepVisitAtom,
	visitPlacesAtom,
	visitWaysAtom,
} from '../../features/visits/visits.store.ts';
import { type Tab, tabTitle } from '../../features/workspace/tabs.model.ts';
import { TabMark } from '../../features/workspace/tabs/TabMark.tsx';
import { workspaceAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { VIEW_ICONS } from '../side-bar/ViewButton.tsx';

const WAYS = [
	{ action: 'goBack', by: -1, icon: 'arrow-left', way: 'back' },
	{ action: 'goForward', by: 1, icon: 'arrow-right', way: 'forward' },
] as const satisfies ReadonlyArray<{
	action: string;
	by: -1 | 1;
	icon: IconName;
	way: 'back' | 'forward';
}>;

/**
 * Back to what was on show before, whatever it was, and on again. A right click tells the
 * places there are.
 *
 * @returns the two buttons
 */
export const VisitButtons = () => {
	const { layout, titleBar: texts } = useAppTexts();
	const ways = useAtomValue(visitWaysAtom);
	const keys = useAtomValue(configOf('keybindings'))?.keybindings ?? {};
	const step = useSetAtom(stepVisitAtom);
	const goTo = useSetAtom(goToVisitAtom);
	const store = useStore();

	const entryOf = (visit: Visit, tabs: readonly Tab[]) => {
		if ('view' in visit)
			return {
				icon: VIEW_ICONS[visit.view],
				label: layout.views[visit.view],
			};

		const path = visit.request?.path ?? visit.path;
		const tab = tabs.find(({ panes }) =>
			panes.some(({ id }) => id === visit.paneId),
		);

		if (path)
			return {
				label: visit.request?.name || nameOf(path),
				leading: <FileIcon path={path} />,
			};

		return tab
			? { label: tabTitle(tab), leading: <TabMark size={20} tab={tab} /> }
			: undefined;
	};
	const showPlaces = (event: MouseEvent<HTMLElement>) => {
		const { tabs } = store.get(workspaceAtom);
		const places = store
			.get(visitPlacesAtom)
			.flatMap(({ index, isHere, visit }): MenuItem[] => {
				const entry = entryOf(visit, tabs);

				return entry
					? [
							{
								id: `visit-${index}`,
								checked: isHere,
								onSelect: () => goTo(index),
								...entry,
							},
						]
					: [];
			});

		if (places.length > 0) showMenu(event, places, { label: texts.places });
		else event.preventDefault();
	};

	return WAYS.map(({ action, by, icon, way }) => {
		const shortcut = shortcutLabel(keys[action]);
		const label = texts[way];

		return (
			<Tooltip
				content={shortcut ? `${label} (${shortcut})` : label}
				describes={false}
				key={way}
			>
				{/* a button that is off hears no right click: what holds it does */}
				<span onContextMenu={showPlaces} role='presentation'>
					<Button
						data-visit={way}
						disabled={!ways[way]}
						icon={icon}
						iconOnly
						onClick={() => step(by)}
						size='sm'
						variant='ghost'
					>
						{label}
					</Button>
				</span>
			</Tooltip>
		);
	});
};
