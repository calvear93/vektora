import { type CommandAction, CommandPalette } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { FileIcon } from '../../file-icon/FileIcon.tsx';
import {
	extensionOf,
	languageByName,
	languageName,
	languageOf,
} from '../language.model.ts';
import {
	chooseForExtensionAtom,
	chooseLanguageAtom,
	chosenFor,
	languageChoicesAtom,
	PLAIN,
} from './language-choice.ts';
import { LANGUAGES } from './languages.table.ts';

export interface LanguageButtonProps {
	/** The file whose language it says. */
	path: string;
	className?: string;
}

/**
 * The language a file is coloured by. Pressed, another is chosen: for the file, and
 * then, if wanted, for every one that ends as it does.
 *
 * @param props - language button props
 *
 * @returns language button
 */
export const LanguageButton = ({ className, path }: LanguageButtonProps) => {
	const texts = useAppTexts();
	const choices = useAtomValue(languageChoicesAtom);
	const choose = useSetAtom(chooseLanguageAtom);
	const chooseForExtension = useSetAtom(chooseForExtensionAtom);
	const [isOpen, setOpen] = useState(false);
	const extension = extensionOf(path);
	const current = languageOf(path, choices) ?? PLAIN;
	const isChosen = chosenFor(choices, path, extension) !== undefined;
	const nameOf = (id: string | undefined) =>
		LANGUAGES.find((language) => language.id === id)?.name ??
		texts.status.plainText;
	const own = nameOf(languageByName(path));
	const forFile: CommandAction[] = [];

	if (isChosen)
		forFile.push({
			id: 'automatic',
			description: texts.languages.automaticHint(own),
			icon: 'refresh',
			label: texts.languages.automatic,
			onSelect: () => {
				choose({ path });
				if (extension) chooseForExtension({ extension, path });
			},
		});
	if (extension && isChosen && choices.extensions[extension] !== current)
		forFile.push({
			id: 'always',
			icon: 'check',
			label: texts.languages.always(nameOf(current), `.${extension}`),
			onSelect: () =>
				chooseForExtension({ id: current, extension, path }),
		});

	return (
		<>
			<button
				aria-haspopup='dialog'
				aria-label={texts.languages.of(
					languageName(path, choices) ?? texts.status.plainText,
				)}
				className={className}
				onClick={() => setOpen(true)}
				type='button'
			>
				{nameOf(current)}
			</button>
			<CommandPalette
				actions={[
					...forFile,
					...[
						{
							id: PLAIN,
							extensions: ['txt'],
							name: texts.status.plainText,
						},
						...LANGUAGES,
					].map(({ id, extensions, name }): CommandAction => ({
						id: `language:${id}`,
						group: texts.languages.all,
						keywords: [id, ...extensions],
						label: name,
						description: [
							id === current && texts.languages.current,
							extensions
								.slice(0, 6)
								.map((end) => `.${end}`)
								.join(' '),
						]
							.filter(Boolean)
							.join(' · '),
						leading: (
							<FileIcon path={`a.${extensions[0] ?? 'txt'}`} />
						),
						onSelect: () => choose({ id, path }),
					})),
				]}
				hotkey={false}
				labels={{
					placeholder: texts.languages.search,
					search: texts.languages.search,
					title: texts.languages.title,
				}}
				onOpenChange={setOpen}
				open={isOpen}
			/>
		</>
	);
};
