import { Button, Icon, type IconName } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type DbConnection,
	type DbError,
	type DbServerInfo,
	type DbStage,
} from '../../../ipc/ipc.model.ts';
import { dbErrorText } from '../engines.ts';
import {
	CAUSES,
	factsOf,
	isFailure,
	jdbcProblemOf,
	type OutcomeTone,
	type Remedy,
	remediesOf,
	stepsOf,
	type StepState,
} from './outcome.model.ts';
import styles from './Outcome.module.css';

const STEP_ICONS: Readonly<Record<StepState, IconName>> = {
	done: 'check',
	failed: 'x-circle',
	none: 'circle-dot',
	now: 'loader',
	skipped: 'minus',
};

/**
 * The way to a server, step by step: how far a try is, or where it stopped.
 *
 * @param props - try steps props
 * @param props.connection - what is tried
 * @param props.passed - the steps that were taken, with how long each one took
 * @param props.told - how it ended; nothing while it goes on
 *
 * @returns try steps
 */
export const TrySteps = ({
	connection,
	passed,
	told,
}: {
	connection: DbConnection;
	passed: ReadonlyMap<DbStage, number>;
	told?: DbError | DbServerInfo;
}) => {
	const texts = useAppTexts().data.connection;

	return (
		<ol className={styles.steps}>
			{stepsOf({ connection, passed, told }).map(({ stage, state }) => (
				<li data-state={state} key={stage}>
					<Icon name={STEP_ICONS[state]} size='sm' />
					<span>{texts.steps[stage]}</span>
					<small>
						{state === 'done' && passed.has(stage)
							? `${Math.round(passed.get(stage)!)} ms`
							: texts.stepStates[state]}
					</small>
				</li>
			))}
		</ol>
	);
};

/**
 * What happened, why, and what can be done: the words of the server are kept folded.
 *
 * @param props - outcome card props
 *
 * @returns outcome card
 */
export const OutcomeCard = ({
	connection,
	isJdbc,
	onOpen,
	onRemedy,
	told,
	usualSeconds,
}: {
	connection: DbConnection;
	/** It goes by its JDBC driver. */
	isJdbc: boolean;
	/** Keeps it and opens it, once it is known to work. */
	onOpen: () => void;
	onRemedy: (remedy: Remedy) => void;
	told: DbError | DbServerInfo;
	/** How long the settings wait, for a connection that says nothing. */
	usualSeconds: number;
}) => {
	const { connection: texts, errors, jdbc } = useAppTexts().data;
	const facts = factsOf(connection, usualSeconds, isJdbc);
	const failure = isFailure(told) ? told : undefined;
	const cause = failure?.cause;
	const look: { icon: IconName; tone: OutcomeTone } = cause
		? CAUSES[cause]
		: failure
			? { icon: 'x-circle', tone: 'danger' }
			: { icon: 'check-circle', tone: 'success' };
	const problem = failure && jdbcProblemOf(failure, isJdbc);
	const words = problem
		? jdbc.problems[problem]
		: cause && texts.causes[cause];
	const raw = failure
		? [failure.code, failure.message, failure.hint]
				.filter(Boolean)
				.join('\n')
		: (told as DbServerInfo).server;

	return (
		<div className={styles.card} data-tone={look.tone} role='status'>
			<span aria-hidden className={styles.mark}>
				<Icon name={look.icon} />
			</span>
			<h4>
				{words?.title ?? (failure ? texts.failed : texts.connected)}
			</h4>
			<p>
				{words?.say(facts) ??
					(failure
						? dbErrorText(failure, errors)
						: texts.worked((told as DbServerInfo).latencyMs))}
			</p>
			<div className={styles.actions}>
				{failure ? (
					remediesOf(failure, connection, isJdbc).map(
						(remedy, index) => (
							<Button
								key={remedy}
								onClick={() => onRemedy(remedy)}
								size='sm'
								type='button'
								variant={index === 0 ? 'outlined' : 'ghost'}
							>
								{remedy === 'waitMore'
									? texts.waitMore(facts.seconds * 2)
									: texts.remedies[remedy]}
							</Button>
						),
					)
				) : (
					<Button
						onClick={onOpen}
						size='sm'
						type='button'
						variant='outlined'
					>
						{texts.saveAndOpen}
					</Button>
				)}
			</div>
			{raw && (
				<details open={failure !== undefined && !cause}>
					<summary>{texts.detail}</summary>
					<pre>{raw}</pre>
				</details>
			)}
		</div>
	);
};
