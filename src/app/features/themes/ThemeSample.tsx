import { type CSSProperties } from 'react';
import { type AppTheme } from './theme.model.ts';
import styles from './themes.module.css';

/** What a theme is drawn from in small. */
export type SampleLook = Pick<AppTheme, 'ansi' | 'colors' | 'syntax'>;

/**
 * The app in small, with the colours of a theme: its bar, a tab, some code and the
 * colours of its terminals.
 *
 * @returns theme sample
 */
export const ThemeSample = ({ look }: { look: SampleLook }) => {
	const { ansi, colors, syntax } = look;

	return (
		<span
			aria-hidden
			className={styles.sample}
			style={
				{
					'--sample-accent': colors.accent,
					'--sample-background': colors.background,
					'--sample-border': colors.border,
					'--sample-ink': colors.foreground,
					'--sample-page': colors.page,
				} as CSSProperties
			}
		>
			<span className={styles.sampleBar}>
				<span className={styles.sampleTab} />
				<span className={styles.sampleTab} />
			</span>
			<span className={styles.sampleCode}>
				{(
					[
						[syntax.keyword, 22],
						[syntax.function, 34],
						[syntax.name, 18],
						[syntax.comment, 48],
						[syntax.string, 30],
						[syntax.number, 14],
					] as const
				).map(([color, width], index) => (
					<span
						// the lines never change their order
						key={index}
						style={{ background: color, inlineSize: `${width}%` }}
					/>
				))}
			</span>
			<span className={styles.sampleAnsi}>
				{(
					[
						'red',
						'green',
						'yellow',
						'blue',
						'magenta',
						'cyan',
					] as const
				).map((name) => (
					<span key={name} style={{ background: ansi[name] }} />
				))}
			</span>
		</span>
	);
};
