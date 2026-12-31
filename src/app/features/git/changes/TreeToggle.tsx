import { Button, Tooltip } from '#libs/ui-core';
import { useAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { changesTreeAtom } from './changes-view.hook.ts';

/**
 * Shows the changed files as a tree or as a list, everywhere they are listed.
 *
 * @returns tree toggle
 */
export const TreeToggle = () => {
	const texts = useAppTexts().git;
	const [isTree, setTree] = useAtom(changesTreeAtom);
	const label = isTree ? texts.asList : texts.asTree;

	return (
		<Tooltip content={label} describes={false}>
			<Button
				icon={isTree ? 'list' : 'list-tree'}
				iconOnly
				onClick={() => setTree(!isTree)}
				size='sm'
				variant='ghost'
			>
				{label}
			</Button>
		</Tooltip>
	);
};
