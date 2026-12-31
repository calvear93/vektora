import { Icon } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { pageStatesAtom } from './browser.store.ts';

export interface PageIconProps {
	/** The pane the page is in. */
	id: string;
	className?: string;
}

/**
 * The icon a page has, or the one of all of them while it says none.
 *
 * @param props - page icon props
 *
 * @returns page icon
 */
export const PageIcon = ({ className, id }: PageIconProps) => {
	const icon = useAtomValue(pageStatesAtom).get(id)?.icon;

	return icon ? (
		<img
			alt=''
			className={className}
			height={16}
			src={icon}
			style={{ borderRadius: 2 }}
			width={16}
		/>
	) : (
		<Icon className={className} name='globe' size='sm' />
	);
};
