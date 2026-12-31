import { AnyIcon } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useEffect } from 'react';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { configOf } from '../../store/config.store.ts';
import { type Program, programOf } from './profile-icon.model.ts';
import {
	loadProgramIconAtom,
	programIconsAtom,
} from './program-icons.store.ts';
import styles from './ProfileIcon.module.css';

/** A tile of one colour: what most of the drawings stand on. */
const Tile = ({ fill }: { fill: string }) => (
	<rect fill={fill} height='22' rx='5.5' width='22' x='1' y='1' />
);

/** Lines of the same weight in every drawing. */
const Lines = ({
	d,
	stroke = '#fff',
	width = 2.2,
}: {
	d: string;
	stroke?: string;
	width?: number;
}) => (
	<path
		d={d}
		fill='none'
		stroke={stroke}
		strokeLinecap='round'
		strokeLinejoin='round'
		strokeWidth={width}
	/>
);

const PowerShell = ({ fill }: { fill: string }) => (
	<>
		<path
			d='M6.6 3h14.2a1.8 1.8 0 0 1 1.75 2.2l-3.1 14A2.3 2.3 0 0 1 17.2 21H3.1a1.8 1.8 0 0 1-1.75-2.2l3.1-14A2.3 2.3 0 0 1 6.6 3Z'
			fill={fill}
		/>
		<Lines d='m8.4 7.4 4.6 4.5-6 4.5M12.8 16.6h4' />
	</>
);

/* each is drawn in a box of 24, with its own colours: they read on light and dark */
const DRAWINGS: Readonly<Record<Program, ReactNode>> = {
	powershell: <PowerShell fill='#2f6fc4' />,
	pwsh: <PowerShell fill='#1d3f8f' />,
	bash: (
		<>
			<Tile fill='#3a4550' />
			<Lines
				d='M12.6 7.6c-.7-1-1.8-1.4-3-1.4-1.8 0-3.1 1-3.1 2.6 0 3.6 6.3 1.8 6.3 5.4 0 1.7-1.4 2.7-3.2 2.7-1.4 0-2.6-.5-3.3-1.6M9.6 4.4v14.4'
				stroke='#7ee08a'
				width={1.7}
			/>
			<Lines d='M15 17.8h4' width={2} />
		</>
	),
	bun: (
		<>
			<path
				d='M12 3.2C6 3.2 1.4 7.6 1.4 12.7c0 4.6 4.6 8.1 10.6 8.1s10.6-3.5 10.6-8.1C22.6 7.6 18 3.2 12 3.2Z'
				fill='#f6dfc2'
				stroke='#8a6547'
				strokeWidth='1.2'
			/>
			<g fill='#3a2a20'>
				<circle cx='7.6' cy='13' r='1.6' />
				<circle cx='16.4' cy='13' r='1.6' />
			</g>
			<Lines d='M10 15.6c.9 1.5 3.1 1.5 4 0' stroke='#b5485d' />
		</>
	),
	cmd: (
		<>
			<Tile fill='#26282c' />
			<path
				d='M6.5 1h11A5.5 5.5 0 0 1 23 6.5H1A5.5 5.5 0 0 1 6.5 1Z'
				fill='#8d949e'
			/>
			<Lines d='m6 10.6 3.6 3.3L6 17.2M12.4 17.4H18' width={2} />
		</>
	),
	debian: (
		<>
			<Tile fill='#c70a4b' />
			<Lines
				d='M13.6 13.4c-1.9.5-3-1-2.5-2.6.6-1.8 3.3-2.3 4.8-.7 1.8 2 .7 5.6-2.2 6.5-3.7 1.1-7-1.7-7-5.3 0-3.7 3-6.3 6.4-6'
				width={1.9}
			/>
		</>
	),
	deno: (
		<>
			<circle cx='12' cy='12' fill='#20262e' r='11' />
			<path
				d='M7 13.4c-1.2-4 1.6-7.6 5.4-7.6 3.2 0 5.2 2.1 5.8 5.2l1.6 7.6a11 11 0 0 1-6.2 4.1l-.5-6.1c-2.6.5-5.4 0-6.1-3.2Z'
				fill='#fff'
			/>
			<circle cx='12.6' cy='9.8' fill='#20262e' r='1.1' />
		</>
	),
	fish: (
		<>
			<Tile fill='#0e8f9c' />
			<path
				d='M4.6 12c2-3.4 4.7-4.8 7.4-4.8 2.2 0 4 1.1 5.2 2.7l2.6-2.3c-.5 1.5-.7 2.9-.7 4.4s.2 2.9.7 4.4l-2.6-2.3c-1.2 1.6-3 2.7-5.2 2.7-2.7 0-5.4-1.4-7.4-4.8Z'
				fill='#ffd46b'
			/>
			<circle cx='9.2' cy='11' fill='#0b4a52' r='1.15' />
		</>
	),
	'git-bash': (
		<>
			<rect
				fill='#e8502f'
				height='16'
				rx='3'
				transform='rotate(45 12 12)'
				width='16'
				x='4'
				y='4'
			/>
			<Lines d='M10 6.8v10.4M10 9.4l4.6 3.4' width={1.8} />
			<g fill='#fff'>
				<circle cx='10' cy='7.4' r='1.9' />
				<circle cx='10' cy='16.6' r='1.9' />
				<circle cx='15' cy='13' r='1.9' />
			</g>
		</>
	),
	node: (
		<>
			<path
				d='M10.7 1.5a2.6 2.6 0 0 1 2.6 0l6.9 4a2.6 2.6 0 0 1 1.3 2.3v8.4a2.6 2.6 0 0 1-1.3 2.3l-6.9 4a2.6 2.6 0 0 1-2.6 0l-6.9-4a2.6 2.6 0 0 1-1.3-2.3V7.8a2.6 2.6 0 0 1 1.3-2.3Z'
				fill='#3f8f3a'
			/>
			<Lines d='M8 16.4V7.8l8 8.6V7.8' width={2} />
		</>
	),
	nu: (
		<>
			<Tile fill='#2f7d4f' />
			<Lines
				d='M5.4 16.4V8.2M5.4 11c.6-1.7 1.6-2.7 3-2.7 1.5 0 2.3 1 2.3 2.8v5.3M14 8.2v5.3c0 1.8.8 2.9 2.3 2.9s2.4-1 2.9-2.7M19.2 8.2v8.2'
				width={1.9}
			/>
		</>
	),
	python: (
		<>
			<path
				d='M11.8 1.6c-3.7 0-4.9 1.4-4.9 3.3v2.5h5.3v1H4.7c-2.1 0-3.3 1.6-3.3 4.2 0 2.7 1.2 4.1 3.1 4.1h2.1v-2.6c0-2 1.5-3.4 3.4-3.4h4.7c1.5 0 2.6-1.2 2.6-2.7V4.9c0-2-1.8-3.3-5.5-3.3Z'
				fill='#3b78ab'
			/>
			<path
				d='M12.2 22.4c3.7 0 4.9-1.4 4.9-3.3v-2.5h-5.3v-1h7.5c2.1 0 3.3-1.6 3.3-4.2 0-2.7-1.2-4.1-3.1-4.1h-1.1v2.6c0 2-1.5 3.4-3.4 3.4H9.3c-1.5 0-2.6 1.2-2.6 2.7v3.1c0 2 1.8 3.3 5.5 3.3Z'
				fill='#f2c53d'
			/>
			<circle cx='9.3' cy='4.9' fill='#fff' r='1' />
			<circle cx='14.7' cy='19.1' fill='#fff' r='1' />
		</>
	),
	ssh: (
		<>
			<Tile fill='#5b51c9' />
			<circle
				cx='8.5'
				cy='12'
				fill='none'
				r='3.3'
				stroke='#fff'
				strokeWidth='2'
			/>
			<Lines d='M11.8 12h7.4v3M16 12v2.3' width={2} />
		</>
	),
	ubuntu: (
		<>
			<circle cx='12' cy='12' fill='#e4531f' r='11' />
			<circle
				cx='12'
				cy='12'
				fill='none'
				r='5'
				stroke='#fff'
				strokeWidth='2'
			/>
			<g fill='#fff' stroke='#e4531f' strokeWidth='1.2'>
				<circle cx='5.5' cy='12' r='2.5' />
				<circle cx='15.25' cy='6.37' r='2.5' />
				<circle cx='15.25' cy='17.63' r='2.5' />
			</g>
		</>
	),
	wsl: (
		<>
			<path
				d='M12 1.5c-3.1 0-4.7 2.2-4.7 5.2 0 3.4-3.5 5.8-3.5 10.2 0 3.6 3.6 5.6 8.2 5.6s8.2-2 8.2-5.6c0-4.4-3.5-6.8-3.5-10.2 0-3-1.6-5.2-4.7-5.2Z'
				fill='#2b3138'
				stroke='#8b95a1'
				strokeWidth='.8'
			/>
			<path
				d='M12 9.2c-2.7 0-4.9 3.6-4.9 7.2 0 2.9 2.2 4.3 4.9 4.3s4.9-1.4 4.9-4.3c0-3.6-2.2-7.2-4.9-7.2Z'
				fill='#f4f6f8'
			/>
			<g fill='#fff'>
				<circle cx='10.1' cy='6.2' r='1.5' />
				<circle cx='13.9' cy='6.2' r='1.5' />
			</g>
			<g fill='#14181c'>
				<circle cx='10.4' cy='6.4' r='.7' />
				<circle cx='13.6' cy='6.4' r='.7' />
			</g>
			<path
				d='m9.7 8.4 2.3-1 2.3 1-2.3 2ZM4.6 20.4l3.7-1.2 1.9 2.7-4 .8ZM19.4 20.4l-3.7-1.2-1.9 2.7 4 .8Z'
				fill='#f5a623'
			/>
		</>
	),
	zsh: (
		<>
			<Tile fill='#23313f' />
			<Lines d='M17 5.8 7 18.2' stroke='#f3c14b' width={2.2} />
			<g fill='none' stroke='#f3c14b' strokeWidth='2'>
				<circle cx='7.9' cy='7.9' r='2.2' />
				<circle cx='16.1' cy='16.1' r='2.2' />
			</g>
		</>
	),
};

export interface ProfileIconProps {
	/** The profile, or what a terminal runs when its profile is gone. */
	profile: Pick<ShellProfile, 'args' | 'command'> &
		Partial<Pick<ShellProfile, 'icon'>>;
	className?: string;
	/** Its side, in pixels. */
	size?: number;
}

/**
 * The icon of a shell profile: the one that was chosen for it; without one, the
 * drawing of the program it runs, or the icon the system has for a program with no
 * drawing here. It only decorates: the name of the profile is always beside it.
 *
 * @param props - profile icon props
 *
 * @returns profile icon
 */
export const ProfileIcon = ({
	className,
	profile,
	size = 18,
}: ProfileIconProps) => {
	const { command, icon } = profile;
	const program = icon ? undefined : programOf(profile);
	const image = useAtomValue(programIconsAtom)[command];
	const loadIcon = useSetAtom(loadProgramIconAtom);
	const isUnknown = !icon && !program;
	// the core only knows the profiles that are saved: one of the settings is, once applied
	const isSaved = useAtomValue(configOf('shells'))?.shells.some(
		(shell) => shell.command === command,
	);

	useEffect(() => {
		if (isUnknown && isSaved) void loadIcon(command);
	}, [command, isSaved, isUnknown, loadIcon]);

	const look = {
		className: [styles.icon, className].filter(Boolean).join(' '),
		height: size,
		width: size,
	};

	if (program)
		return (
			<svg
				{...look}
				aria-hidden
				data-program={program}
				focusable={false}
				viewBox='0 0 24 24'
			>
				{DRAWINGS[program]}
			</svg>
		);

	if (isUnknown && image)
		return <img {...look} alt='' data-program='system' src={image} />;

	return (
		<AnyIcon
			className={className}
			name={icon ?? ''}
			style={{ blockSize: size, inlineSize: size }}
			usual='terminal'
		/>
	);
};
