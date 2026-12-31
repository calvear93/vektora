import { Icon, Kbd } from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { useRef } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	folderName,
	mainTab,
	namingPane,
	tabTitle,
} from '../workspace/tabs.model.ts';
import { TabMark } from '../workspace/tabs/TabMark.tsx';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { recentPlacesAtom } from '../home/places.store.ts';
import { searchAtom } from './omnisearch.store.ts';
import { SearchPanel } from './SearchPanel.tsx';
import styles from './Omnisearch.module.css';

export interface OmnisearchProps {
	/** Its shortcut, as a person reads it. */
	keys?: string;
}

/**
 * Where the person is, in the middle of the field: the tab on show and its folder. With no
 * tabs, what the field is for.
 *
 * @returns here
 */
const Here = () => {
	const texts = useAppTexts().quick;
	const tab = mainTab(useAtomValue(workspaceAtom));

	if (!tab)
		return <span className={styles.triggerText}>{texts.placeholder}</span>;

	const pane = namingPane(tab);
	const folder = pane.document ? undefined : (pane.cwd ?? pane.launch.cwd);
	const place = folder && folderName(folder);
	const title = tabTitle(tab);

	return (
		<span className={styles.here} title={pane.document?.path ?? folder}>
			<span aria-hidden className={styles.hereMark}>
				<TabMark tab={tab} />
			</span>
			<strong>{title}</strong>
			{place && place !== title && <span>— {place}</span>}
		</span>
	);
};

/**
 * The search of the title bar: one field for everything the app has. At rest it is a
 * button that reads as a field; pressed, the field and its results open over it.
 *
 * @param props - omnisearch props
 *
 * @returns omnisearch
 */
export const Omnisearch = ({ keys }: OmnisearchProps) => {
	const texts = useAppTexts().quick;
	const [scope, setScope] = useAtom(searchAtom);
	// followed all along: another window may add to it
	useAtomValue(recentPlacesAtom);
	const trigger = useRef<HTMLButtonElement>(null);

	return (
		<>
			<button
				aria-expanded={scope !== null}
				aria-label={texts.open}
				className={styles.trigger}
				onClick={() => setScope('all')}
				// what has the keyboard keeps it until the field takes it: it goes back there
				onMouseDown={(event) => event.preventDefault()}
				ref={trigger}
				type='button'
			>
				<Icon name='search' />
				<Here />
				{keys && <Kbd className={styles.triggerKeys}>{keys}</Kbd>}
			</button>
			{scope && <SearchPanel scope={scope} trigger={trigger} />}
		</>
	);
};
