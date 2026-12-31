import { toast } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { openLink } from '../../browser/browser.store.ts';
import { useMarkdownLabels } from '../../viewers/markdown/markdown-labels.hook.ts';
import { MarkdownPreview } from '../../viewers/markdown/MarkdownPreview.tsx';

export interface PlanTextProps {
	/** The folder Claude works in: its links are found from it. */
	cwd: string;
	/** What it is, for who does not see it; a plan, when it is not said. */
	name?: string;
	text: string;
}

/**
 * A plan of Claude as a page: what it wrote in Markdown, cleaned as any page is.
 *
 * @param props - the plan
 *
 * @returns plan
 */
export const PlanText = ({ cwd, name, text }: PlanTextProps) => {
	const labels = useMarkdownLabels();
	const { asks } = useAppTexts();

	return (
		<MarkdownPreview
			basePath={cwd}
			isPiece
			labels={labels(name ?? asks.planName)}
			// a plan needs no picture, and reading one is not asked for
			loadImage={() => Promise.reject(new Error('no pictures'))}
			onOpenExternal={openLink}
			onOpenFile={() => toast(asks.planLink)}
			text={text}
		/>
	);
};
