import { type ReactNode } from 'react';
import { type Role } from './avatar.model.ts';
import styles from './AgentAvatar.module.css';

/** How a figure is drawn: its colour, its body, and where its eyes are. */
export interface Drawing {
	body: ReactNode;
	color: string;
	/** Where its eyes are, from the left. */
	eyes?: readonly number[];
	/** How far down its eyes are. */
	eyeY?: number;
	/** Its eyes are ink on its face, and not lights on a screen. */
	hasDarkEyes?: boolean;
}

/* every bot is drawn in a box of 64, of the same head, ears and screen; what is over it,
   or an outline of its own, tells its role even at the size of a tab */

const EARS = (
	<>
		<rect
			className={styles.shade}
			height='13'
			rx='3'
			width='7'
			x='5'
			y='32'
		/>
		<rect
			className={styles.shade}
			height='13'
			rx='3'
			width='7'
			x='52'
			y='32'
		/>
	</>
);

const HEAD = (
	<rect
		className={styles.body}
		height='38'
		rx='13'
		width='44'
		x='10'
		y='19'
	/>
);

const SCREEN = (
	<rect
		className={styles.screen}
		height='21'
		rx='9'
		width='33'
		x='15.5'
		y='27'
	/>
);

const FACE = (
	<>
		{EARS}
		{HEAD}
		{SCREEN}
	</>
);

const TEETH = [0, 45, 90, 135, 180, 225, 270, 315] as const;

export const BOTS: Readonly<Record<Role, Drawing>> = {
	orchestrator: {
		color: '#5b6cf0',
		body: (
			<>
				<path
					className={styles.gold}
					d='M15 22 12 6l10.5 7L32 3l9.5 10L52 6l-3 16Z'
				/>
				<circle className={styles.red} cx='32' cy='14.5' r='2.6' />
				{FACE}
			</>
		),
	},
	general: {
		color: '#6b7688',
		body: (
			<>
				<path className={styles.limb} d='M32 20V10' />
				<circle className={styles.gold} cx='32' cy='8' r='4.2' />
				{FACE}
			</>
		),
	},
	developer: {
		color: '#2f80ed',
		body: (
			<>
				<path
					className={styles.bracket}
					d='M9 28 2.5 38 9 48M55 28 61.5 38 55 48'
				/>
				<path className={styles.limb} d='M36.5 6 27.5 16' />
				{HEAD}
				{SCREEN}
			</>
		),
	},
	explorer: {
		color: '#0fa3b1',
		body: (
			<>
				<path className={styles.limb} d='M32 20v-6' />
				<path
					className={styles.plate}
					d='M17 5a15.5 15.5 0 0 0 30 0Z'
				/>
				<circle className={styles.gold} cx='32' cy='4.5' r='3' />
				{FACE}
			</>
		),
	},
	planner: {
		color: '#8b5cf6',
		body: (
			<>
				<path className={styles.limb} d='M25 20V3' />
				<path className={styles.gold} d='M26 3h21l-5 5.5 5 5.5H26Z' />
				{FACE}
			</>
		),
	},
	reviewer: {
		color: '#d9468f',
		eyes: [23.5, 40.5],
		body: (
			<>
				<path className={styles.limb} d='M32 20v-8' />
				<circle className={styles.plate} cx='32' cy='9.5' r='6.5' />
				<path className={styles.mark} d='M28.8 9.7 31.2 12l4.2-4.8' />
				{HEAD}
				<path className={styles.temple} d='M14 35 6 32M50 35l8-3' />
				<circle
					className={styles.lensRim}
					cx='23.5'
					cy='37.5'
					r='8.6'
				/>
				<circle
					className={styles.lensRim}
					cx='40.5'
					cy='37.5'
					r='8.6'
				/>
			</>
		),
	},
	tester: {
		color: '#27a567',
		body: (
			<>
				<path className={styles.plate} d='M27 2h10v7l8 12H19l8-12Z' />
				<path className={styles.liquid} d='M24.5 13h15l5.3 8H19.2Z' />
				<path className={styles.limb} d='M25 2h14' />
				{FACE}
			</>
		),
	},
	security: {
		color: '#475569',
		body: (
			<>
				<path
					className={styles.body}
					d='M32 5 56 13v20c0 14-10 22-24 28C18 55 8 47 8 33V13Z'
				/>
				{SCREEN}
				<path className={styles.gold} d='M30.6 19h2.8l1 5.5h-4.8Z' />
				<circle className={styles.gold} cx='32' cy='18' r='3.2' />
			</>
		),
	},
	devops: {
		color: '#e8743b',
		body: (
			<>
				{TEETH.map((turn) => (
					<rect
						className={styles.shade}
						height='12'
						key={turn}
						rx='2.5'
						transform={`rotate(${turn} 32 37)`}
						width='10'
						x='27'
						y='6'
					/>
				))}
				<circle className={styles.body} cx='32' cy='37' r='23' />
				{SCREEN}
			</>
		),
	},
	data: {
		color: '#0e9384',
		body: (
			<>
				<path
					className={styles.body}
					d='M10 14v38c0 4 10 7.5 22 7.5S54 56 54 52V14Z'
				/>
				{SCREEN}
				<ellipse
					className={styles.lid}
					cx='32'
					cy='14'
					rx='22'
					ry='7.5'
				/>
				<path className={styles.seam} d='M10 23.5c5 5 39 5 44 0' />
			</>
		),
	},
	designer: {
		color: '#ef5da8',
		body: (
			<>
				{FACE}
				<path
					className={styles.cap}
					d='M8 23C6 10 24 4 40 7c13 2.5 18 10 14 14.5C42 17 24 18 8 23Z'
				/>
				<path className={styles.limb} d='M36 7l3-5' />
			</>
		),
	},
	writer: {
		color: '#b7791f',
		body: (
			<>
				{FACE}
				<g transform='rotate(38 52 18)'>
					<rect
						className={styles.gold}
						height='26'
						rx='1.5'
						width='8'
						x='48'
						y='0'
					/>
					<path className={styles.plate} d='M48 26h8l-4 8Z' />
					<rect
						className={styles.rubber}
						height='6'
						rx='2'
						width='8'
						x='48'
						y='-3'
					/>
				</g>
			</>
		),
	},
	support: {
		color: '#3f9ae0',
		body: (
			<>
				<path className={styles.band} d='M8 36C8 4 56 4 56 36' />
				{HEAD}
				{SCREEN}
				<rect
					className={styles.shade}
					height='17'
					rx='4.5'
					width='10'
					x='3'
					y='30'
				/>
				<rect
					className={styles.shade}
					height='17'
					rx='4.5'
					width='10'
					x='51'
					y='30'
				/>
				<path className={styles.limb} d='M56 46c0 9-6 12-14 12' />
				<circle className={styles.gold} cx='40' cy='58' r='3.6' />
			</>
		),
	},
	clinical: {
		color: '#e5484d',
		body: (
			<>
				<path
					className={styles.plate}
					d='M16 22 13 8q19-7 38 0l-3 14Z'
				/>
				<path className={styles.cross} d='M32 7.5v10M27 12.5h10' />
				{FACE}
			</>
		),
	},
	integration: {
		color: '#7c5cd6',
		body: (
			<>
				<path className={styles.limb} d='M16 21V11M48 21V11' />
				<path
					className={`${styles.limb} ${styles.link}`}
					d='M18 9h28'
				/>
				<circle className={styles.gold} cx='16' cy='9' r='5' />
				<circle className={styles.mint} cx='48' cy='9' r='5' />
				{FACE}
			</>
		),
	},
	manager: {
		color: '#334e8c',
		eyeY: 28.5,
		body: (
			<>
				<g transform='translate(0 -9)'>
					<path className={styles.limb} d='M32 20v-6' />
					<rect
						className={styles.gold}
						height='5.5'
						rx='2.7'
						width='20'
						x='22'
						y='11'
					/>
					{FACE}
				</g>
				<path className={styles.plate} d='M17 50h30l-3 13H20Z' />
				<path
					className={styles.red}
					d='M28.5 50h7l-1.8 4 2.8 9h-9l2.8-9Z'
				/>
			</>
		),
	},
};
