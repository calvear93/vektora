import { Alert, Button, Spinner, useLocale } from '#libs/ui-core';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { errorWords } from '../../../ipc/error-words.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { AuthorDetail } from '../../git/AuthorDetail.tsx';
import { type FilePoint, useBlame } from '../../git/blame.hook.ts';
import { agoOf, type BlamePart } from '../../git/git.model.ts';
import { CodeView } from '../code/CodeView.tsx';
import { useAuthorWords } from './author-words.hook.ts';
import styles from './PastFile.module.css';

/** A place in the past of a file: the commit it is seen in, and the line that led there. */
export interface PastPoint extends FilePoint {
	line: number;
}

/**
 * The place a line leads back to: the file as it was before the commit that wrote it.
 *
 * @param part - the commit
 * @param line - the line
 *
 * @returns the place; `null` for the commit that made the file
 */
export const beforePart = (
	{ path, previous, previousPath }: BlamePart,
	line: number,
): PastPoint | null =>
	previous ? { hash: previous, line, path: previousPath ?? path } : null;

export interface PastFileProps {
	/** The file, whole. */
	path: string;
	point: PastPoint;
	/** How many steps back it is. */
	steps: number;
	onBack: () => void;
	onBefore: (point: PastPoint) => void;
	onClose: () => void;
}

/**
 * A file as it was in a commit, only to be read, with who wrote each line until then: from
 * there one goes on back, step by step, and returns the same way.
 *
 * @param props - past file props
 *
 * @returns past file
 */
export const PastFile = ({
	onBack,
	onBefore,
	onClose,
	path,
	point,
	steps,
}: PastFileProps) => {
	const { viewers: texts } = useAppTexts();
	const words = useAuthorWords();
	const { locale } = useLocale();
	const { hash, line, path: was } = point;
	const name = `${hash}\n${was}`;
	const [read, setRead] = useState<{
		name: string;
		error?: string;
		text?: string | null;
	}>();
	const blame = useBlame({
		at: point,
		isOn: true,
		path,
		version: '',
	});

	useEffect(() => {
		let isCurrent = true;

		void ipc()
			.git.textAt(path, hash, was)
			.then(
				(text) => isCurrent && setRead({ name, text }),
				(error: unknown) =>
					isCurrent && setRead({ error: errorWords(error), name }),
			);

		return () => {
			isCurrent = false;
		};
	}, [hash, name, path, was]);

	const shown = read?.name === name ? read : undefined;
	const newest = blame?.parts.find((part) => part.hash === hash);

	return (
		<div className={styles.past} data-past-file={hash}>
			<div className={styles.head}>
				<Button
					icon='arrow-left'
					onClick={onBack}
					size='sm'
					variant='ghost'
				>
					{texts.git.back}
				</Button>
				<span className={styles.where}>
					{texts.git.asItWas(hash.slice(0, 7))}
					{newest &&
						` · ${newest.author}, ${agoOf(
							new Date(newest.time * 1000).toISOString(),
							locale,
						)}`}
					{!path.replaceAll('\\', '/').endsWith(was) && ` · ${was}`}
				</span>
				{steps > 1 && (
					<Button onClick={onClose} size='sm' variant='ghost'>
						{texts.git.toNow}
					</Button>
				)}
			</div>
			{!shown && (
				<div className={styles.wait}>
					<Spinner label={texts.loading} />
				</div>
			)}
			{shown?.error && <Alert tone='danger'>{shown.error}</Alert>}
			{shown?.text === null && (
				<Alert tone='info'>{texts.git.notThere}</Alert>
			)}
			{typeof shown?.text === 'string' && (
				<div className={styles.text}>
					<CodeView
						authors={{ ...words, hasColumn: true, isInLine: false }}
						blame={
							blame && { parts: blame.parts, text: shown.text }
						}
						isLineQuiet
						key={name}
						labels={{
							editor: texts.git.asItWas(hash.slice(0, 7)),
							loading: texts.loading,
						}}
						line={line}
						path={path}
						readOnly
						renderAuthor={(part, at, close) => (
							<AuthorDetail
								dir={blame?.dir ?? ''}
								onBefore={(from) => {
									const next = beforePart(from, at);

									if (next) onBefore(next);
								}}
								onDone={close}
								part={part}
							/>
						)}
						text={shown.text}
					/>
				</div>
			)}
		</div>
	);
};
