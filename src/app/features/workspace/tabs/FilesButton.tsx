import { Button, Tooltip } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { shownInBarsAtom } from '../../../layout/layout.store.ts';
import { configOf } from '../../../store/config.store.ts';
import { useAppActions } from '../../shortcuts/actions.hook.ts';
import { shortcutLabel } from '../../shortcuts/keybindings.ts';

/**
 * Shows the files, or puts them away, in whichever bar they live. It is pressed while
 * they are in sight.
 *
 * @returns files button
 */
export const FilesButton = () => {
	const label = useAppTexts().titleBar.files;
	const actions = useAppActions();
	const keys = shortcutLabel(
		useAtomValue(configOf('keybindings'))?.keybindings.toggleFiles,
	);
	const isShown = useAtomValue(shownInBarsAtom).includes('files');

	return (
		<Tooltip
			content={keys ? `${label} (${keys})` : label}
			describes={false}
		>
			<Button
				aria-pressed={isShown}
				data-files-button=''
				icon='folder'
				iconOnly
				onClick={() => actions.toggleFiles()}
				size='sm'
				variant='ghost'
			>
				{label}
			</Button>
		</Tooltip>
	);
};
