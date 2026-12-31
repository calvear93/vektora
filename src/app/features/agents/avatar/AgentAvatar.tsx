import { type ComponentProps, type CSSProperties } from 'react';
import {
	type AvatarGesture,
	type AvatarMood,
	type Figure,
	isFigure,
} from './avatar.model.ts';
import { BOTS, type Drawing } from './bots.tsx';
import { FIGURES_BEYOND } from './figures.tsx';
import { MORE_FIGURES } from './more-figures.tsx';
import { ROBOTS } from './robots.tsx';
import styles from './AgentAvatar.module.css';

const DRAWINGS: Readonly<Record<Figure, Drawing>> = {
	...BOTS,
	...FIGURES_BEYOND,
	...MORE_FIGURES,
	...ROBOTS,
};

/**
 * The colour a figure has of its own.
 *
 * @param figure - the figure
 *
 * @returns its colour
 */
export const colorOfFigure = (figure: Figure) => DRAWINGS[figure].color;

export interface AgentAvatarProps extends Omit<
	ComponentProps<'svg'>,
	'children' | 'height' | 'role' | 'viewBox' | 'width'
> {
	/** What it is drawn as: the bot of its role, or the figure that was chosen. */
	figure: Figure;
	/** What it shows of its agent. */
	mood: AvatarMood;
	className?: string;
	/** What a working agent is doing. */
	gesture?: AvatarGesture;
	/** What it says to assistive technology; without it, it only decorates. */
	label?: string;
	/** Its side, in pixels. */
	size?: 20 | 32 | 56;
}

/**
 * The avatar of an agent: a small bot of its role, or another figure, that shows, at a glance, what its agent
 * is doing. Its mood and its gesture are attributes its styles draw and move; nothing here
 * runs while it is on screen.
 *
 * @param props - which figure, what it shows, and its size
 *
 * @returns agent avatar
 */
export const AgentAvatar = ({
	className,
	figure,
	gesture,
	label,
	mood,
	size = 32,
	style,
	...rest
}: AgentAvatarProps) => {
	const name = isFigure(figure) ? figure : 'general';
	const {
		body,
		color,
		eyes = [25, 39],
		eyeY = 37.5,
		hasDarkEyes,
	} = DRAWINGS[name];

	return (
		<svg
			{...rest}
			aria-hidden={label ? undefined : true}
			aria-label={label}
			className={
				className ? `${styles.avatar} ${className}` : styles.avatar
			}
			data-dark-eyes={hasDarkEyes || undefined}
			data-figure={name}
			data-gesture={mood === 'working' ? gesture : undefined}
			data-mood={mood}
			height={size}
			role={label ? 'img' : undefined}
			style={{ '--avatar-own': color, ...style } as CSSProperties}
			viewBox='0 0 64 64'
			width={size}
		>
			<g className={styles.figure}>
				{body}
				<g className={styles.eyes}>
					{eyes.map((x) => (
						<g key={x} transform={`translate(${x} ${eyeY})`}>
							<rect
								className={styles.eye}
								height='10.4'
								rx='3.2'
								width='6.4'
								x='-3.2'
								y='-5.2'
							/>
							<path className={styles.eyeClosed} d='M-4.5 0h9' />
							<path
								className={styles.eyeHappy}
								d='M-4.5 2q4.5-7 9 0'
							/>
							<path
								className={styles.eyeCross}
								d='M-3.5-3.5l7 7M3.5-3.5l-7 7'
							/>
						</g>
					))}
				</g>
			</g>

			{/* what a working agent holds: one of them shows, by its gesture */}
			<g className={styles.propWrite}>
				<path className={styles.paper} d='M44 58l1.5-5.5 4 4Z' />
				<path
					className={styles.pencil}
					d='M45.5 52.5 54.5 43.5l4 4-9 9Z'
				/>
			</g>
			<g className={styles.propRun}>
				<rect
					className={styles.chip}
					height='15'
					rx='4'
					width='21'
					x='41'
					y='44'
				/>
				<path className={styles.chipLine} d='M45.5 48.5l3.2 3-3.2 3' />
				<path className={styles.caret} d='M51.5 55h5.5' />
			</g>
			<g className={styles.propSearch}>
				<circle className={styles.lens} cx='48' cy='48' r='6.5' />
				<path className={styles.handle} d='M53 53l5.5 5.5' />
			</g>
			<g className={styles.propRead}>
				<path
					className={styles.paper}
					d='M38.5 46q5.5-3 10.5 0 5-3 10.5 0v12q-5.5-3-10.5 0-5-3-10.5 0Z'
				/>
				<path className={styles.paperLine} d='M49.5 46v12' />
			</g>
			<g className={styles.propCode}>
				<rect
					className={styles.chip}
					height='15'
					rx='4'
					width='21'
					x='41'
					y='44'
				/>
				<path
					className={styles.chipLine}
					d='M47.5 48.2l-3.2 3.3 3.2 3.3M55.5 48.2l3.2 3.3-3.2 3.3'
				/>
				<path className={styles.slash} d='M52.8 47.6l-2.6 7.8' />
			</g>
			<g className={styles.propTest}>
				<path
					className={styles.paper}
					d='M48 42.5h8M49.7 42.5v5.2L44.4 57a2 2 0 0 0 1.8 3h11.6a2 2 0 0 0 1.8-3l-5.3-9.3v-5.2'
				/>
				<path
					className={styles.potion}
					d='M47.6 54h8.8l2 3.6a1 1 0 0 1-.9 1.4H46.5a1 1 0 0 1-.9-1.4Z'
				/>
			</g>
			<g className={styles.propGit}>
				<rect
					className={styles.chip}
					height='20'
					rx='4.5'
					width='20'
					x='42'
					y='41'
				/>
				<path
					className={styles.branch}
					d='M48 46.5v9M48 53.5c0-3 8-1.5 8-5.5'
				/>
				<circle className={styles.commit} cx='48' cy='46' r='2.4' />
				<circle className={styles.commit} cx='48' cy='56' r='2.4' />
				<circle className={styles.commit} cx='56' cy='46.5' r='2.6' />
			</g>
			<g className={styles.propWeb}>
				<circle className={styles.globe} cx='51' cy='51.5' r='8.6' />
				<path
					className={styles.globeLine}
					d='M42.6 51.5h16.8M51 43c-4.6 4.6-4.6 12.4 0 17M51 43c4.6 4.6 4.6 12.4 0 17'
				/>
			</g>
			<g className={styles.propLead}>
				<rect
					className={styles.chip}
					height='20'
					rx='4.5'
					width='21'
					x='41'
					y='41'
				/>
				<path
					className={styles.branch}
					d='M51.5 47v4M46.5 55v-4h10v4'
				/>
				<circle className={styles.commit} cx='51.5' cy='46' r='2.6' />
				<circle className={styles.commit} cx='46.5' cy='56' r='2.4' />
				<circle className={styles.commit} cx='56.5' cy='56' r='2.4' />
			</g>
			<g className={styles.propThink}>
				<circle cx='45' cy='10' r='2.6' />
				<circle cx='52.5' cy='7' r='2.6' />
				<circle cx='60' cy='10' r='2.6' />
			</g>

			{/* what the other moods add beside the figure */}
			<g className={styles.badgeWaiting}>
				<circle
					className={styles.badgeDisc}
					cx='52'
					cy='12'
					r='10.75'
				/>
				<path className={styles.badgeMark} d='M52 6.5v6.5M52 17v.1' />
			</g>
			<g className={styles.badgeError}>
				<circle
					className={styles.badgeDisc}
					cx='52'
					cy='12'
					r='10.75'
				/>
				<path
					className={styles.badgeMark}
					d='M48.2 8.2l7.6 7.6M55.8 8.2l-7.6 7.6'
				/>
			</g>
			<g className={styles.sleep}>
				<path d='M44 13h6l-6 7h6' />
				<path d='M54 3h5l-5 6h5' />
			</g>
		</svg>
	);
};
