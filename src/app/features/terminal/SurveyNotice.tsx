import { Button } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { type SurveyOption, surveyTone } from './claude-survey.model.ts';
import { surveysAtom } from './survey.store.ts';
import { getSession } from './terminal.registry.ts';
import styles from './SurveyNotice.module.css';

/** What gives the session away goes last: it is never the first thing at hand. */
const isGiving = ({ label }: SurveyOption) => /^yes\b/iu.test(label);

export interface SurveyNoticeProps {
	paneId: string;
}

/**
 * What Claude asks of itself, in a corner of its terminal: how it is doing, or whether the
 * session may be given to Anthropic. Each button types the key Claude says; nothing is
 * answered by itself, and it goes when the question does.
 *
 * @param props - survey notice props
 *
 * @returns survey notice; nothing when Claude asks nothing
 */
export const SurveyNotice = ({ paneId }: SurveyNoticeProps) => {
	const texts = useAppTexts().survey;
	const survey = useAtomValue(surveysAtom)[paneId];
	const place = useAtomValue(configOf('agents'))?.agents.surveys;

	if (!survey || (place && place !== 'notice')) return null;

	const { isFree, kind, options } = survey;
	const isShare = kind === 'share';
	const ordered = isShare
		? options.toSorted((one, other) => +isGiving(one) - +isGiving(other))
		: options;

	return (
		<section
			aria-label={texts.label}
			className={styles.notice}
			data-kind={kind}
			// the keyboard stays with the terminal
			onPointerDown={(event) => event.preventDefault()}
		>
			<p className={styles.question} role='status'>
				{isShare ? texts.share : texts.rating}
			</p>
			{isShare && <p className={styles.detail}>{texts.shareDetail}</p>}
			<div className={styles.options}>
				{ordered.map((option) => (
					<Button
						className={styles.option}
						data-tone={surveyTone(survey, option)}
						disabled={!isFree}
						key={option.key}
						onClick={() =>
							getSession(paneId)?.answerSurvey(option.key)
						}
						size='sm'
						variant={
							/^dismiss$/iu.test(option.label)
								? 'ghost'
								: 'outlined'
						}
					>
						{texts.options[
							option.label.toLowerCase().replaceAll('’', "'")
						] ?? option.label}
					</Button>
				))}
			</div>
			{!isFree && <p className={styles.detail}>{texts.notFree}</p>}
		</section>
	);
};
