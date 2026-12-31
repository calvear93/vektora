import { Button } from '#libs/ui-core';
import { useState } from 'react';
import { openLink } from '../../browser/browser.store.ts';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { useMarkdownLabels } from '../markdown/markdown-labels.hook.ts';
import { MarkdownView } from '../markdown/MarkdownView.tsx';
import { AnsiText } from './AnsiText.tsx';
import { HtmlOutput } from './HtmlOutput.tsx';
import { type JsonObject } from './notebook.json.ts';
import { foldText, readOutput } from './output.model.ts';
import styles from './NotebookPage.module.css';

/** A formula is written between its marks; some programs leave them out. */
const asMaths = (text: string) =>
	text.includes('$') ? text : `$$\n${text.trim()}\n$$`;

/** A text, folded when it is a long one. */
const TextOutput = ({ text, tone }: { text: string; tone?: 'error' }) => {
	const texts = useAppTexts().viewers.notebook;
	const [isWhole, setWhole] = useState(false);
	const { hidden, text: start } = foldText(text);

	return (
		<>
			<pre className={styles.text} data-tone={tone}>
				<AnsiText text={isWhole ? text : start} />
			</pre>
			{hidden > 0 && (
				<Button
					onClick={() => setWhole(!isWhole)}
					size='sm'
					variant='ghost'
				>
					{isWhole ? texts.showLess : texts.showRest(hidden)}
				</Button>
			)}
		</>
	);
};

export interface CellOutputProps {
	/** The folder of the notebook: the pictures of its texts are found from it. */
	basePath: string;
	/** The output, as the file keeps it. */
	output: JsonObject;
}

/**
 * What a cell gave: its text, its picture, its table, its formula. Nothing in it runs.
 *
 * @param props - cell output props
 *
 * @returns cell output
 */
export const CellOutput = ({ basePath, output }: CellOutputProps) => {
	const texts = useAppTexts().viewers.notebook;
	const markdownLabels = useMarkdownLabels();
	const shown = readOutput(output);

	switch (shown.kind) {
		case 'html':
			return (
				<HtmlOutput
					html={shown.html}
					label={texts.output}
					onOpenExternal={openLink}
				/>
			);
		case 'image':
			return (
				<img
					alt={texts.figure}
					className={styles.image}
					src={shown.src}
				/>
			);
		case 'latex':
		case 'markdown':
			return (
				<MarkdownView
					basePath={basePath}
					isPiece
					labels={markdownLabels(texts.output)}
					loadImage={(path) => ipc().files.readImage(path)}
					onOpenExternal={openLink}
					onOpenFile={() => undefined}
					text={
						shown.kind === 'latex'
							? asMaths(shown.text)
							: shown.text
					}
				/>
			);
		case 'scripted':
			return (
				<>
					{shown.text && <TextOutput text={shown.text} />}
					<p className={styles.note}>{texts.scripted}</p>
				</>
			);
		case 'text':
			return <TextOutput text={shown.text} tone={shown.tone} />;
		default:
			return <p className={styles.note}>{texts.unknownOutput}</p>;
	}
};
