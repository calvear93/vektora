import { AnyIcon, Icon } from '#libs/ui-core';
import { PageIcon } from '../browser/PageIcon.tsx';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { LookMark } from '../look/LookMark.tsx';
import { PaneProfileIcon } from './tabs/PaneProfileIcon.tsx';
import { type Pane, type Tab } from './tabs.model.ts';

export interface PaneIconProps {
	pane: Pane;
	/** The icon its tab was given, if it was. */
	tabIcon?: Tab['icon'];
}

const KIND_ICONS = {
	agent: 'bot',
	diff: 'columns',
	flow: 'workflow',
	history: 'git-commit',
	http: 'send',
	merge: 'git-merge',
	proposal: 'columns',
	query: 'database',
	regex: 'regex',
} as const;

/**
 * The icon of a pane: of the program of a terminal, of the kind of a file, or of what
 * else it is.
 *
 * @param props - pane icon props
 *
 * @returns pane icon
 */
export const PaneIcon = ({ pane, tabIcon }: PaneIconProps) => {
	if (pane.kind === 'terminal' && !tabIcon)
		return <PaneProfileIcon pane={pane} />;
	if (pane.kind === 'document' && pane.document)
		return <FileIcon path={pane.document.path} />;

	if (pane.kind === 'browser') return <PageIcon id={pane.id} />;

	// a terminal is told by what its tab was given
	if (pane.kind === 'terminal' && tabIcon) return <LookMark icon={tabIcon} />;

	return pane.kind in KIND_ICONS ? (
		<Icon
			name={KIND_ICONS[pane.kind as keyof typeof KIND_ICONS]}
			size='sm'
		/>
	) : (
		<AnyIcon name={tabIcon ?? 'terminal'} size='sm' usual='terminal' />
	);
};
