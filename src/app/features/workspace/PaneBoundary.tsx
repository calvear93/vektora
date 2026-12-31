import { Button, EmptyState } from '#libs/ui-core';
import { Component, type ReactNode } from 'react';
import { useRouteError } from 'react-router';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import styles from './PaneBoundary.module.css';

/** What an error says of itself. */
const wordsOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

const Failed = ({
	error,
	onAgain,
}: {
	error: unknown;
	onAgain: () => void;
}) => {
	const texts = useAppTexts().failed;

	return (
		<div className={styles.root} role='alert'>
			<EmptyState
				icon='alert-triangle'
				title={texts.title}
				action={
					<Button icon='refresh' onClick={onAgain} variant='outlined'>
						{texts.again}
					</Button>
				}
			>
				{texts.hint}
			</EmptyState>
			<code className={styles.words}>{wordsOf(error)}</code>
		</div>
	);
};

interface PaneBoundaryState {
	failure: { error: unknown } | null;
}

/**
 * Holds what fails while a part of the app is drawn: that part says so and can be shown
 * again, and the rest, with its terminals, goes on.
 */
export class PaneBoundary extends Component<
	{ children: ReactNode },
	PaneBoundaryState
> {
	static getDerivedStateFromError(error: unknown): PaneBoundaryState {
		return { failure: { error } };
	}

	override state: PaneBoundaryState = { failure: null };

	override render() {
		const { failure } = this.state;

		return failure ? (
			<Failed
				error={failure.error}
				onAgain={() => this.setState({ failure: null })}
			/>
		) : (
			this.props.children
		);
	}
}

/**
 * What is shown when the app itself fails, and not one of its parts.
 *
 * @returns app failed
 */
export const AppFailed = () => {
	const error = useRouteError();
	const texts = useAppTexts().failed;

	return (
		<div className={styles.root} role='alert'>
			<EmptyState
				icon='alert-triangle'
				title={texts.appTitle}
				action={
					<Button icon='refresh' onClick={() => location.reload()}>
						{texts.reload}
					</Button>
				}
			>
				{texts.appHint}
			</EmptyState>
			<code className={styles.words}>{wordsOf(error)}</code>
		</div>
	);
};
