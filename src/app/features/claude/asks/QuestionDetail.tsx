import { Spinner } from '#libs/ui-core';
import { lazy, Suspense } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { InlineText } from './InlineText.tsx';
import { detailBlocks } from './question-text.model.ts';
import styles from './Question.module.css';

// what draws Markdown is heavy, and most questions are a line
const PlanText = lazy(async () => {
	const { PlanText: Text } = await import('./PlanText.tsx');

	return { default: Text };
});

export interface QuestionDetailProps {
	/** The folder Claude works in. */
	cwd: string;
	text: string;
}

/**
 * What Claude tells to answer a question: its lines as it wrote them, and its lists, its
 * tables and its code as a page.
 *
 * @param props - the detail
 *
 * @returns question detail; nothing when there is none
 */
export const QuestionDetail = ({ cwd, text }: QuestionDetailProps) => {
	const texts = useAppTexts().asks;

	if (text === '') return null;

	return (
		<div
			aria-label={texts.detail}
			className={styles.detail}
			role='region'
			// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a long one is gone through with the keyboard
			tabIndex={0}
		>
			{detailBlocks(text).map((block, at) =>
				block.kind === 'page' ? (
					<div className={styles.piece} key={at}>
						<Suspense
							fallback={
								<Spinner label={texts.loading} size='sm' />
							}
						>
							<PlanText
								cwd={cwd}
								name={texts.detail}
								text={block.text}
							/>
						</Suspense>
					</div>
				) : (
					<div className={styles.lines} key={at}>
						{block.lines.map(({ mark, text: line }, row) => (
							<p key={row}>
								{mark && <span>{mark}</span>}
								<span>
									<InlineText text={line} />
								</span>
							</p>
						))}
					</div>
				),
			)}
		</div>
	);
};
