import { Dialog } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ToolPlacesField } from '../tool-order/ToolPlacesField.tsx';
import {
	FILES_TOOL_ICONS,
	FILES_TOOLS,
	type FilesToolId,
} from './files-tools.model.ts';
import { fileManager } from './files.model.ts';

/**
 * Which buttons of the explorer are at hand, and which are behind its three dots.
 *
 * @param props - files tools field props
 * @param props.hint - says how it is used, where nothing else does
 *
 * @returns files tools field
 */
export const FilesToolsField = ({ hint }: { hint?: string }) => {
	const texts = useAppTexts().files;
	const labels: Record<FilesToolId, string> = {
		'copy-path': texts.copyPath,
		expand: texts.expandAll,
		hidden: texts.showHidden,
		'new-file': texts.newFile,
		'new-folder': texts.newFolder,
		'open-in': texts.openIn[fileManager()],
		pin: texts.pin,
		refresh: texts.refresh,
		repository: texts.atRepository,
		terminal: texts.terminalHere,
	};

	return (
		<ToolPlacesField
			hint={hint}
			lookOf={(id) => ({
				icon: FILES_TOOL_ICONS[id as FilesToolId],
				label: labels[id as FilesToolId],
			})}
			set={FILES_TOOLS}
		/>
	);
};

export interface FilesToolsDialogProps {
	open: boolean;
	onOpenChange: (isOpen: boolean) => void;
}

/**
 * The same, over the explorer: it is seen there as it changes.
 *
 * @param props - whether it is open
 *
 * @returns files tools dialog
 */
export const FilesToolsDialog = ({
	onOpenChange,
	open,
}: FilesToolsDialogProps) => {
	const texts = useAppTexts().toolPlaces;

	return (
		<Dialog
			description={texts.hint}
			onOpenChange={onOpenChange}
			open={open}
			title={texts.title}
		>
			<FilesToolsField />
		</Dialog>
	);
};
