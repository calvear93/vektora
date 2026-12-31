import { errorWords } from '../../ipc/error-words.ts';
import {
	Badge,
	CopyButton,
	formatNumber,
	Icon,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { commitSummary } from './commit-summary.cache.ts';
import { agoOf, type CommitSummary } from './git.model.ts';
import { gitBranchesAtom } from './git.store.ts';
import { readRefs, REF_TONES } from './graph.model.ts';
import styles from './CommitCard.module.css';

/** What is known of a commit before it is read: what its row says. */
export interface KnownCommit {
	hash: string;
	author?: string;
	date?: string;
	refs?: string[];
	subject?: string;
}

export interface CommitCardProps {
	commit: KnownCommit;
	/** The folder of the repository. */
	dir: string;
	/** What can be done with it, at its end. */
	actions?: ReactNode;
}

/**
 * What a commit says, for a card over its row: who made it and when, its whole message, how
 * much it changed, what points at it and its hash. It is read as the card opens; until then
 * it says what the row knew.
 *
 * @param props - commit card props
 *
 * @returns commit card
 */
export const CommitCard = ({ actions, commit, dir }: CommitCardProps) => {
	const texts = useAppTexts().git;
	const { locale } = useLocale();
	const branches = useAtomValue(gitBranchesAtom);
	const [read, setRead] = useState<{ error?: string; of?: CommitSummary }>(
		{},
	);
	const { hash } = commit;

	useEffect(() => {
		let isCurrent = true;

		void commitSummary(dir, hash).then(
			(of) => isCurrent && setRead({ of }),
			(error: unknown) =>
				isCurrent && setRead({ error: errorWords(error) }),
		);

		return () => {
			isCurrent = false;
		};
	}, [dir, hash]);

	const { error, of } = read;
	const author = of?.author ?? commit.author;
	const date = of?.date ?? commit.date;
	const [subject, ...rest] = (of?.message ?? commit.subject ?? '').split(
		'\n',
	);
	const body = rest.join('\n').trim();
	const refs = readRefs(
		commit.refs ?? of?.refs ?? [],
		new Set(
			branches.filter(({ remote }) => remote).map(({ name }) => name),
		),
	);

	return (
		<article
			aria-label={texts.commitOf(hash.slice(0, 7))}
			className={styles.card}
			data-commit-card={hash}
		>
			<header className={styles.who}>
				<Icon name='user' size='sm' />
				<strong>{author}</strong>
				{date && (
					<time dateTime={date}>
						{`${agoOf(date, locale)} (${new Date(
							date,
						).toLocaleString(locale, {
							dateStyle: 'long',
							timeStyle: 'short',
						})})`}
					</time>
				)}
			</header>
			<div className={styles.message}>
				<p className={styles.subject}>{subject}</p>
				{body && <p className={styles.body}>{body}</p>}
			</div>
			<p aria-live='polite' className={styles.counts}>
				{error ??
					(of ? (
						<>
							<span>
								{texts.cardFiles(
									of.files,
									formatNumber(of.files, locale),
								)}
							</span>
							{of.insertions > 0 && (
								<span data-side='added'>
									{texts.cardInsertions(
										of.insertions,
										formatNumber(of.insertions, locale),
									)}
								</span>
							)}
							{of.deletions > 0 && (
								<span data-side='removed'>
									{texts.cardDeletions(
										of.deletions,
										formatNumber(of.deletions, locale),
									)}
								</span>
							)}
						</>
					) : (
						texts.loading
					))}
			</p>
			{refs.length > 0 && (
				<div className={styles.refs}>
					{refs.map(({ kind, name }) => (
						<Badge
							key={`${kind}:${name}`}
							size='sm'
							tone={REF_TONES[kind]}
						>
							<Icon
								name={
									kind === 'tag' ? 'bookmark' : 'git-branch'
								}
								size='sm'
							/>
							{name}
						</Badge>
					))}
				</div>
			)}
			<footer className={styles.end}>
				<Icon name='git-commit' size='sm' />
				<code>{hash.slice(0, 7)}</code>
				<CopyButton
					labels={{ copy: texts.copyHash }}
					size='sm'
					value={of?.hash ?? hash}
					variant='ghost'
				/>
				{actions && <div className={styles.actions}>{actions}</div>}
			</footer>
		</article>
	);
};
