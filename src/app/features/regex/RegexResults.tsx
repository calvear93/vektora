import {
	Alert,
	Button,
	CopyButton,
	EmptyState,
	Icon,
	Input,
	SegmentedControl,
} from '#libs/ui-core';
import { type ReactNode } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type ExplainedPart } from './regex.explain.ts';
import { type RegexCase, type RegexWork } from './regex.model.ts';
import { groupMark } from './regex.paint.ts';
import { type ParsedRegex, type Span } from './regex.parse.ts';
import {
	type RegexMatch,
	replaceMatches,
	splitByMatches,
} from './regex.run.ts';
import marks from './RegexField.module.css';
import styles from './RegexPane.module.css';

/** How many matches, or pieces, are listed: the rest are seen in the text. */
const LISTED = 300;

/** How much of what was found is shown in its place. */
const SHOWN = 400;

/** Part of a text, with what is not seen drawn. */
const Found = ({ children }: { children: string }) => (
	<code className={styles.found}>
		{children.slice(0, SHOWN).replaceAll('\n', '↵').replaceAll('\t', '⇥') ||
			'∅'}
		{children.length > SHOWN && '…'}
	</code>
);

/** What is pointed at, in the text and in the expression. */
export interface Looked {
	/** Of the expression. */
	pattern?: Span;
	/** Of the text. */
	text?: Span;
}

export interface MatchesViewProps {
	matches: readonly RegexMatch[];
	names: ParsedRegex['names'];
	text: string;
	/** Where a group is in the expression. */
	groupSpan: (index: number) => Span | undefined;
	onLook: (looked: Looked | undefined) => void;
}

/**
 * What was found, one match after the other, with what each group took.
 *
 * @param props - matches view props
 *
 * @returns matches view
 */
export const MatchesView = ({
	groupSpan,
	matches,
	names,
	onLook,
	text,
}: MatchesViewProps) => {
	const texts = useAppTexts().regex;

	return (
		<ol className={styles.list}>
			{matches.slice(0, LISTED).map((match, index) => (
				<li key={`${match.from}:${match.to}`}>
					{/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- what is pointed at is also in the list */}
					<div
						className={styles.line}
						onMouseEnter={() => onLook({ text: match })}
						onMouseLeave={() => onLook(undefined)}
					>
						<span className={styles.place}>{index + 1}</span>
						<Found>{text.slice(match.from, match.to)}</Found>
						<span className={styles.place}>
							{texts.place(match.from, match.to)}
						</span>
					</div>
					{match.groups.map((group, place) => (
						// eslint-disable-next-line jsx-a11y/no-static-element-interactions -- as above
						<div
							className={styles.group}
							// a group is told by its place
							// eslint-disable-next-line react/no-array-index-key
							key={place}
							onMouseEnter={() =>
								onLook({
									pattern: groupSpan(place + 1),
									text: group ?? undefined,
								})
							}
							onMouseLeave={() => onLook(undefined)}
						>
							<span className={marks[groupMark(place + 1)]}>
								{texts.group(place + 1, names.get(place + 1))}
							</span>
							{group ? (
								<Found>
									{text.slice(group.from, group.to)}
								</Found>
							) : (
								<em>{texts.noGroup}</em>
							)}
						</div>
					))}
				</li>
			))}
		</ol>
	);
};

export interface ReplaceViewProps {
	matches: readonly RegexMatch[];
	names: ParsedRegex['names'];
	groups: number;
	text: string;
	work: RegexWork;
	onChange: (replacement: string) => void;
}

/**
 * The text with each match written again, as it is typed.
 *
 * @param props - replace view props
 *
 * @returns replace view
 */
export const ReplaceView = ({
	groups,
	matches,
	names,
	onChange,
	text,
	work: { engine, replacement },
}: ReplaceViewProps) => {
	const texts = useAppTexts().regex;
	const made = replaceMatches(text, matches, { engine, names, replacement });
	const pieces = [
		engine === 'icu' ? '$0' : '$&',
		...Array.from({ length: Math.min(groups, 9) }, (_, index) => {
			const name = names.get(index + 1);

			if (!name) return `$${index + 1}`;

			return engine === 'icu' ? `\${${name}}` : `$<${name}>`;
		}),
	];

	return (
		<div className={styles.stack}>
			<div className={styles.replace}>
				<Input
					aria-label={texts.replaceWith}
					autoCapitalize='off'
					onChange={(event) => onChange(event.target.value)}
					placeholder={texts.replaceWith}
					size='sm'
					spellCheck={false}
					value={replacement}
				/>
				{pieces.map((piece) => (
					<Button
						key={piece}
						onClick={() => onChange(replacement + piece)}
						size='sm'
						variant='outlined'
					>
						{piece}
					</Button>
				))}
				{made !== undefined && (
					<CopyButton
						labels={{ copy: texts.copyResult }}
						value={made}
					/>
				)}
			</div>
			{made === undefined ? (
				<Alert tone='danger'>{texts.wrongReplacement}</Alert>
			) : (
				<pre aria-label={texts.replaced} className={styles.result}>
					{made}
				</pre>
			)}
		</div>
	);
};

/**
 * The pieces of the text between the matches.
 *
 * @param props - the text and its matches
 *
 * @returns split view
 */
export const SplitView = ({
	matches,
	text,
}: Pick<ReplaceViewProps, 'matches' | 'text'>) => {
	const texts = useAppTexts().regex;
	const pieces = splitByMatches(text, matches);

	return (
		<>
			<p className={styles.told}>{texts.pieceCount(pieces.length)}</p>
			<ol className={styles.list}>
				{pieces.slice(0, LISTED).map((piece, index) => (
					// a piece is told by its place
					// eslint-disable-next-line react/no-array-index-key
					<li className={styles.line} key={index}>
						<span className={styles.place}>{index + 1}</span>
						<Found>{piece}</Found>
					</li>
				))}
			</ol>
		</>
	);
};

export interface CasesViewProps {
	cases: readonly RegexCase[];
	/** Whether each matches, once it is known. */
	found: readonly boolean[] | undefined;
	onChange: (cases: readonly RegexCase[]) => void;
}

/**
 * Texts that have to match, and texts that have not to, with whether each does as it is
 * expected to.
 *
 * @param props - cases view props
 *
 * @returns cases view
 */
export const CasesView = ({ cases, found, onChange }: CasesViewProps) => {
	const texts = useAppTexts().regex;
	const change = (id: string, next: Partial<RegexCase>) =>
		onChange(
			cases.map((one) => (one.id === id ? { ...one, ...next } : one)),
		);
	const passed = cases.filter(
		({ isMatch }, index) => found?.[index] === isMatch,
	).length;

	return (
		<div className={styles.stack}>
			<p className={styles.told}>
				{cases.length > 0 && found
					? texts.casesPassed(passed, cases.length)
					: texts.casesHint}
			</p>
			<ul className={styles.cases}>
				{cases.map(({ id, isMatch, text }, index) => {
					const isRight = found && found[index] === isMatch;

					return (
						<li key={id}>
							<span
								className={styles.verdict}
								data-right={isRight}
							>
								{isRight !== undefined && (
									<Icon
										label={
											isRight
												? texts.asExpected
												: texts.notExpected
										}
										name={isRight ? 'check' : 'close'}
										size='sm'
									/>
								)}
							</span>
							<SegmentedControl
								legend={texts.expected}
								onValueChange={(value) =>
									change(id, { isMatch: value === 'yes' })
								}
								options={[
									{ label: texts.mustMatch, value: 'yes' },
									{ label: texts.notMatch, value: 'no' },
								]}
								size='sm'
								value={isMatch ? 'yes' : 'no'}
							/>
							<Input
								aria-label={texts.caseText}
								onChange={(event) =>
									change(id, { text: event.target.value })
								}
								size='sm'
								spellCheck={false}
								value={text}
							/>
							<Button
								icon='close'
								iconOnly
								onClick={() =>
									onChange(
										cases.filter((one) => one.id !== id),
									)
								}
								size='sm'
								variant='ghost'
							>
								{texts.removeCase}
							</Button>
						</li>
					);
				})}
			</ul>
			<div>
				<Button
					icon='plus'
					onClick={() =>
						onChange([
							...cases,
							{
								id: crypto.randomUUID(),
								isMatch: true,
								text: '',
							},
						])
					}
					size='sm'
					variant='outlined'
				>
					{texts.addCase}
				</Button>
			</div>
		</div>
	);
};

export interface ExplainViewProps {
	/** Where the pointer is in the expression. */
	at: number | undefined;
	parts: readonly ExplainedPart[];
	onLook: (looked: Looked | undefined) => void;
}

/**
 * The expression in words, part by part.
 *
 * @param props - explain view props
 *
 * @returns explain view
 */
export const ExplainView = ({ at, onLook, parts }: ExplainViewProps) => {
	// the one the pointer is in, and the smallest of the ones that have it
	const [here] =
		at === undefined
			? []
			: parts
					.filter(({ from, to }) => at >= from && at < to)
					.toSorted(
						(one, other) =>
							one.to - one.from - (other.to - other.from),
					);

	return (
		<ul className={styles.parts}>
			{parts.map((part) => (
				<li
					data-looked={part === here || undefined}
					key={`${part.from}:${part.to}:${part.depth}`}
					onMouseEnter={() => onLook({ pattern: part })}
					onMouseLeave={() => onLook(undefined)}
					style={{ paddingInlineStart: `${part.depth * 1.25}rem` }}
				>
					<span
						className={
							part.group === undefined
								? undefined
								: marks[groupMark(part.group)]
						}
					>
						{part.text}
					</span>
				</li>
			))}
		</ul>
	);
};

/**
 * What is said in the place of a view that has nothing to show.
 *
 * @param props - the text
 *
 * @returns nothing found
 */
export const NothingYet = ({ children }: { children: ReactNode }) => (
	<EmptyState icon='regex' title={children} />
);
