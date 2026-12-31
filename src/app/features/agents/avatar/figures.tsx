import { type Drawing } from './bots.tsx';
import { type FirstFigureName } from './avatar.model.ts';
import { pixels } from './pixels.tsx';
import styles from './AgentAvatar.module.css';

/* the figures that are no role: each in the box of 64 of the bots, with the same eyes, so
   every mood is drawn on them as on a bot */

export const FIGURES_BEYOND: Readonly<Record<FirstFigureName, Drawing>> = {
	cat: {
		color: '#7c8aa5',
		hasDarkEyes: true,
		body: (
			<>
				<path
					className={styles.body}
					d='M13 30 12 9l14 9ZM51 30l1-21-14 9Z'
				/>
				<path
					className={styles.pink}
					d='M16 21l-.5-6 6 4ZM48 21l.5-6-6 4Z'
				/>
				<rect
					className={styles.body}
					x='9'
					y='17'
					width='46'
					height='40'
					rx='19'
				/>
				<path className={styles.pink} d='M30 45h4l-2 2.6Z' />
				<path
					className={styles.ink}
					d='M32 47.6q-2.6 4-5.6 1.4M32 47.6q2.6 4 5.6 1.4M4 42l8 1.4M4 49l8-1M60 42l-8 1.4M60 49l-8-1'
				/>
			</>
		),
	},
	fox: {
		color: '#e8762d',
		hasDarkEyes: true,
		body: (
			<>
				<path
					className={styles.body}
					d='M10 32 9 7l17 13ZM54 32l1-25-17 13Z'
				/>
				<path
					className={styles.body}
					d='M7 32Q9 17 32 17t25 15Q50 57 32 58 14 57 7 32Z'
				/>
				<path
					fill='#fff4e8'
					d='M9 38q9 0 15 8 4 6 8 6t8-6q6-8 15-8-6 18-23 20Q15 56 9 38Z'
				/>
				<ellipse fill='#23262e' cx='32' cy='50' rx='3.6' ry='2.8' />
			</>
		),
	},
	owl: {
		color: '#8a6242',
		hasDarkEyes: true,
		eyes: [24, 40],
		eyeY: 34,
		body: (
			<>
				<path
					className={styles.body}
					d='M12 26 10 8l15 9h14l15-9-2 18q5 32-20 32T12 26Z'
				/>
				<circle
					fill='#fff4e0'
					stroke='var(--avatar-edge)'
					strokeWidth='1.6'
					cx='23.5'
					cy='34'
					r='11'
				/>
				<circle
					fill='#fff4e0'
					stroke='var(--avatar-edge)'
					strokeWidth='1.6'
					cx='40.5'
					cy='34'
					r='11'
				/>
				<path className={styles.gold} d='M28.5 42h7L32 49Z' />
			</>
		),
	},
	panda: {
		color: '#e9edf3',
		body: (
			<>
				<circle fill='#2b2f38' cx='14' cy='17' r='8.5' />
				<circle fill='#2b2f38' cx='50' cy='17' r='8.5' />
				<rect
					className={styles.body}
					x='8'
					y='14'
					width='48'
					height='43'
					rx='21'
				/>
				<ellipse
					fill='#2b2f38'
					transform='rotate(18 23 37)'
					cx='23'
					cy='37'
					rx='8'
					ry='9.5'
				/>
				<ellipse
					fill='#2b2f38'
					transform='rotate(-18 41 37)'
					cx='41'
					cy='37'
					rx='8'
					ry='9.5'
				/>
				<ellipse fill='#2b2f38' cx='32' cy='47.5' rx='3.4' ry='2.4' />
			</>
		),
	},
	rabbit: {
		color: '#c9b8e8',
		hasDarkEyes: true,
		body: (
			<>
				<rect
					className={styles.body}
					x='15'
					y='2'
					width='12'
					height='30'
					rx='6'
				/>
				<rect
					className={styles.body}
					x='37'
					y='2'
					width='12'
					height='30'
					rx='6'
				/>
				<rect
					className={styles.pink}
					x='18.5'
					y='7'
					width='5'
					height='20'
					rx='2.5'
				/>
				<rect
					className={styles.pink}
					x='40.5'
					y='7'
					width='5'
					height='20'
					rx='2.5'
				/>
				<rect
					className={styles.body}
					x='10'
					y='22'
					width='44'
					height='36'
					rx='18'
				/>
				<path className={styles.pink} d='M30 46h4l-2 2.4Z' />
				<rect
					className={styles.plate}
					x='28.5'
					y='50'
					width='7'
					height='6'
					rx='1.5'
				/>
			</>
		),
	},
	frog: {
		color: '#4fb35c',
		hasDarkEyes: true,
		eyes: [19, 45],
		eyeY: 19,
		body: (
			<>
				<circle className={styles.body} cx='19' cy='19' r='11' />
				<circle className={styles.body} cx='45' cy='19' r='11' />
				<rect
					className={styles.body}
					x='6'
					y='22'
					width='52'
					height='34'
					rx='17'
				/>
				<circle fill='#fff' cx='19' cy='19' r='7.5' />
				<circle fill='#fff' cx='45' cy='19' r='7.5' />
				<path className={styles.ink} d='M18 42q14 10 28 0' />
			</>
		),
	},
	penguin: {
		color: '#34466b',
		hasDarkEyes: true,
		body: (
			<>
				<ellipse
					className={styles.body}
					cx='32'
					cy='34'
					rx='23'
					ry='25'
				/>
				<path
					fill='#f7f9fc'
					d='M32 27q-5-7-12-4t-5 14q2 18 17 19 15-1 17-19 2-11-5-14t-12 4Z'
				/>
				<path className={styles.gold} d='M27 43h10l-5 6Z' />
			</>
		),
	},
	bear: {
		color: '#a0673f',
		hasDarkEyes: true,
		body: (
			<>
				<circle className={styles.body} cx='14' cy='18' r='8.5' />
				<circle className={styles.body} cx='50' cy='18' r='8.5' />
				<circle className={styles.pink} cx='14' cy='18' r='4' />
				<circle className={styles.pink} cx='50' cy='18' r='4' />
				<rect
					className={styles.body}
					x='8'
					y='14'
					width='48'
					height='43'
					rx='21'
				/>
				<ellipse fill='#f1d7bb' cx='32' cy='48' rx='10' ry='7.5' />
				<ellipse fill='#23262e' cx='32' cy='45.5' rx='3.4' ry='2.4' />
			</>
		),
	},
	ghost: {
		color: '#cfd8ef',
		hasDarkEyes: true,
		body: (
			<>
				<path
					className={styles.body}
					d='M10 56V31q0-23 22-23t22 23v25l-7.3-5-7.3 5-7.4-5-7.4 5-7.3-5Z'
				/>
				<ellipse
					className={styles.pink}
					cx='17'
					cy='45'
					rx='3.4'
					ry='2'
				/>
				<ellipse
					className={styles.pink}
					cx='47'
					cy='45'
					rx='3.4'
					ry='2'
				/>
			</>
		),
	},
	octopus: {
		color: '#d0569c',
		hasDarkEyes: true,
		body: (
			<>
				<path
					className={styles.body}
					d='M10 32Q10 8 32 8t22 24v12q0 5 4 6-1 7-8 6-3 4-8 0-5 4-10 0-5 4-10 0-5 4-8 0-7 1-8-6 4-1 4-6Z'
				/>
				<circle fill='#fff' opacity='.45' cx='20' cy='20' r='2.4' />
				<circle fill='#fff' opacity='.45' cx='28' cy='15' r='1.8' />
				<path className={styles.ink} d='M28 47q4 3 8 0' />
			</>
		),
	},
	martian: {
		color: '#8bd450',
		eyes: [22, 42],
		eyeY: 35,
		body: (
			<>
				<path className={styles.limb} d='M20 18 14 6M44 18l6-12' />
				<circle className={styles.gold} cx='14' cy='6' r='3.4' />
				<circle className={styles.gold} cx='50' cy='6' r='3.4' />
				<path
					className={styles.body}
					d='M32 13q25 0 24 18-2 18-24 27Q10 49 8 31q-1-18 24-18Z'
				/>
				<ellipse
					className={styles.screen}
					transform='rotate(20 22 35)'
					cx='22'
					cy='35'
					rx='9'
					ry='7'
				/>
				<ellipse
					className={styles.screen}
					transform='rotate(-20 42 35)'
					cx='42'
					cy='35'
					rx='9'
					ry='7'
				/>
			</>
		),
	},
	cyclops: {
		color: '#8b5cf6',
		hasDarkEyes: true,
		eyes: [32],
		eyeY: 32,
		body: (
			<>
				<path
					className={styles.plate}
					d='M15 20 9 7l14 6ZM49 20l6-13-14 6Z'
				/>
				<rect
					className={styles.body}
					x='9'
					y='13'
					width='46'
					height='44'
					rx='18'
				/>
				<circle className={styles.plate} cx='32' cy='32' r='13' />
				<path fill='#fff' d='M22 50h20l-3 3-3-3-4 3-4-3-3 3Z' />
			</>
		),
	},
	slime: {
		color: '#2fb7b0',
		hasDarkEyes: true,
		body: (
			<>
				<path
					className={styles.body}
					d='M8 50Q6 16 32 14q26 2 24 36 0 7-7 7H15q-7 0-7-7Z'
				/>
				<ellipse
					fill='#fff'
					opacity='.55'
					transform='rotate(-32 20 25)'
					cx='20'
					cy='25'
					rx='5'
					ry='3'
				/>
				<path className={styles.ink} d='M28 47q4 4 8 0' />
			</>
		),
	},
	dragon: {
		color: '#d9483b',
		hasDarkEyes: true,
		body: (
			<>
				<path
					className={styles.gold}
					d='M14 22 8 5l15 10ZM50 22 56 5 41 15Z'
				/>
				<path className={styles.gold} d='M27 14l5-9 5 9Z' />
				<rect
					className={styles.body}
					x='9'
					y='14'
					width='46'
					height='43'
					rx='18'
				/>
				<ellipse fill='#ffd9a8' cx='32' cy='49' rx='14' ry='7' />
				<circle fill='#23262e' cx='27.5' cy='48' r='1.5' />
				<circle fill='#23262e' cx='36.5' cy='48' r='1.5' />
			</>
		),
	},
	doctor: {
		color: '#2f8f9d',
		hasDarkEyes: true,
		body: (
			<>
				<rect
					className={styles.skin}
					x='11'
					y='18'
					width='42'
					height='40'
					rx='18'
				/>
				<path
					className={styles.body}
					d='M9 27Q9 7 32 7t23 20q-23-7-46 0Z'
				/>
				<path
					fill='none'
					stroke='#fff'
					strokeWidth='3'
					strokeLinecap='round'
					d='M32 11v9M27.5 15.5h9'
				/>
				<path className={styles.ink} d='M28 49q4 3 8 0' />
			</>
		),
	},
	astronaut: {
		color: '#dfe6f0',
		body: (
			<>
				<rect
					className={styles.shade}
					x='5'
					y='30'
					width='7'
					height='14'
					rx='3'
				/>
				<rect
					className={styles.shade}
					x='52'
					y='30'
					width='7'
					height='14'
					rx='3'
				/>
				<circle className={styles.body} cx='32' cy='34' r='24' />
				<rect
					className={styles.screen}
					x='13'
					y='23'
					width='38'
					height='26'
					rx='13'
				/>
				<path
					fill='none'
					stroke='#fff'
					strokeWidth='2'
					strokeLinecap='round'
					opacity='.5'
					d='M19 30q4-4 9-4'
				/>
			</>
		),
	},
	ninja: {
		color: '#39404f',
		hasDarkEyes: true,
		body: (
			<>
				<rect
					className={styles.body}
					x='9'
					y='11'
					width='46'
					height='46'
					rx='20'
				/>
				<rect
					className={styles.skin}
					x='13'
					y='29'
					width='38'
					height='16'
					rx='8'
				/>
				<path
					className={styles.red}
					d='M9 22q23-6 46 0v6q-23-6-46 0Z'
				/>
				<path className={styles.red} d='M54 22l8-3-2 6 3 4-9-1Z' />
			</>
		),
	},
	wizard: {
		color: '#5b4bc4',
		hasDarkEyes: true,
		eyeY: 38,
		body: (
			<>
				<rect
					className={styles.skin}
					x='12'
					y='24'
					width='40'
					height='32'
					rx='16'
				/>
				<path
					fill='#eef1f6'
					stroke='#9aa3b5'
					strokeWidth='1.4'
					d='M14 46q4 14 18 16 14-2 18-16-8 6-18 4-10 2-18-4Z'
				/>
				<path
					className={styles.body}
					d='M5 29q27-9 54 0L41 22 36 2 21 21Z'
				/>
				<path
					className={styles.gold}
					d='M32 11l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5Z'
				/>
			</>
		),
	},
	detective: {
		color: '#9b6b43',
		hasDarkEyes: true,
		body: (
			<>
				<rect
					className={styles.skin}
					x='12'
					y='22'
					width='40'
					height='35'
					rx='16'
				/>
				<path
					className={styles.body}
					d='M4 28q28-8 56 0-6-5-12-6Q46 7 38 9q-6 3-12 0-8-2-10 13-6 1-12 6Z'
				/>
				<path
					fill='none'
					stroke='#2b2f38'
					strokeWidth='3.4'
					d='M16 22q16-4 32 0'
				/>
				<circle
					fill='#dff3ff'
					fillOpacity='.5'
					stroke='#2b2f38'
					strokeWidth='2'
					cx='39'
					cy='38'
					r='8'
				/>
				<path className={styles.ink} d='M27 50h10' />
			</>
		),
	},
	chef: {
		color: '#e2574c',
		hasDarkEyes: true,
		body: (
			<>
				<rect
					className={styles.skin}
					x='12'
					y='23'
					width='40'
					height='35'
					rx='16'
				/>
				<path
					className={styles.plate}
					d='M15 26V17q-7-2-4-9 4-5 9-2 5-6 12-4 7-2 12 4 6-3 9 2 3 7-4 9v9q-17-5-34 0Z'
				/>
				<path className={styles.body} d='M20 58q12-8 24 0l-3 4H23Z' />
				<path fill='#6b4a33' d='M25 47q7-4 14 0-3 3-7 1-4 2-7-1Z' />
			</>
		),
	},
	invader: {
		color: '#57c46a',
		eyes: [22, 42],
		eyeY: 35,
		body: pixels([
			'...#.....#...',
			'....#...#....',
			'...#######...',
			'..#########..',
			'.###########.',
			'.##ooo#ooo##.',
			'.##ooo#ooo##.',
			'.##ooo#ooo##.',
			'.###########.',
			'.#.#######.#.',
			'.#.#.....#.#.',
			'....##.##....',
		]),
	},
	specter: {
		color: '#5b8def',
		eyes: [22, 42],
		eyeY: 34,
		body: pixels([
			'....#####....',
			'..#########..',
			'.###########.',
			'.###########.',
			'#############',
			'##oooo#oooo##',
			'##oooo#oooo##',
			'##oooo#oooo##',
			'#############',
			'#############',
			'#############',
			'##.###.###.##',
			'#...#...#...#',
		]),
	},
	feline: {
		color: '#f0a43a',
		eyes: [20, 44],
		eyeY: 34,
		body: pixels([
			'.#.........#.',
			'.##.......##.',
			'.###.....###.',
			'.###########.',
			'#############',
			'##ooo###ooo##',
			'##ooo###ooo##',
			'##ooo###ooo##',
			'######-######',
			'#####-#-#####',
			'.###########.',
			'..#########..',
		]),
	},
	heart: {
		color: '#e5486d',
		eyes: [22, 42],
		eyeY: 30,
		body: pixels([
			'..###...###..',
			'.#####.#####.',
			'#############',
			'#w###########',
			'##oooo#oooo##',
			'##oooo#oooo##',
			'##oooo#oooo##',
			'.###########.',
			'..#########..',
			'...#######...',
			'....#####....',
			'.....###.....',
		]),
	},
	skull: {
		color: '#dfe4ee',
		eyes: [18, 46],
		eyeY: 34,
		body: pixels([
			'...#######...',
			'..#########..',
			'.###########.',
			'#############',
			'#############',
			'#oooo###oooo#',
			'#oooo###oooo#',
			'#oooo###oooo#',
			'######-######',
			'.####---####.',
			'..#########..',
			'..#.#.#.#.#..',
		]),
	},
	console: {
		color: '#8a93a6',
		eyes: [23, 41],
		eyeY: 28,
		body: pixels([
			'.###########.',
			'#############',
			'#ooooooooooo#',
			'#ooooooooooo#',
			'#ooooooooooo#',
			'#ooooooooooo#',
			'#ooooooooooo#',
			'#ooooooooooo#',
			'#############',
			'##-#######w##',
			'#---####w####',
			'##-##########',
			'.###########.',
		]),
	},
	mug: {
		color: '#c9764a',
		hasDarkEyes: true,
		eyes: [23, 37],
		eyeY: 37,
		body: (
			<>
				<path
					fill='none'
					stroke='#9aa3b5'
					strokeWidth='2.6'
					strokeLinecap='round'
					d='M25 13q-4-4 0-9M36 13q-4-4 0-9'
				/>
				<path
					fill='none'
					stroke='var(--avatar-edge)'
					strokeWidth='5'
					d='M50 28h4q8 0 8 9t-8 9h-6'
				/>
				<path
					className={styles.body}
					d='M8 19h44v27q0 11-11 11H19Q8 57 8 46Z'
				/>
				<ellipse fill='#4a2c1b' cx='30' cy='20' rx='22' ry='4.5' />
			</>
		),
	},
	cactus: {
		color: '#3f9d62',
		hasDarkEyes: true,
		eyeY: 28,
		body: (
			<>
				<path
					fill='none'
					stroke='var(--avatar-edge)'
					strokeWidth='8'
					strokeLinecap='round'
					d='M17 34H11q-6 0-6-7v-5M47 30h6q6 0 6-7v-4'
				/>
				<rect
					className={styles.body}
					x='16'
					y='6'
					width='32'
					height='46'
					rx='16'
				/>
				<path
					className={styles.pink}
					d='M32 5l2 3 4-1-1 4-5 1-5-1-1-4 4 1Z'
				/>
				<path
					fill='#c9764a'
					stroke='#7e4526'
					strokeWidth='1.6'
					d='M12 47h40l-4 13H16Z'
				/>
			</>
		),
	},
	bulb: {
		color: '#f2c237',
		hasDarkEyes: true,
		eyeY: 27,
		body: (
			<>
				<path
					className={styles.body}
					d='M32 4q21 0 21 21 0 10-8 17-2 3-2 6H21q0-3-2-6-8-7-8-17Q11 4 32 4Z'
				/>
				<path
					fill='none'
					stroke='#6b7688'
					strokeWidth='4'
					strokeLinecap='round'
					d='M22 50h20M23 55h18M27 60h10'
				/>
			</>
		),
	},
	rocket: {
		color: '#e6ebf4',
		eyes: [26, 38],
		eyeY: 32.5,
		body: (
			<>
				<path
					className={styles.red}
					d='M18 36 6 50l12 2ZM46 36l12 14-12 2Z'
				/>
				<path className={styles.gold} d='M26 54l6 9 6-9Z' />
				<path
					className={styles.body}
					d='M32 2q16 12 16 34 0 11-5 18H21q-5-7-5-18Q16 14 32 2Z'
				/>
				<rect
					className={styles.screen}
					x='18'
					y='24'
					width='28'
					height='17'
					rx='8.5'
				/>
			</>
		),
	},
	book: {
		color: '#3b7dd8',
		hasDarkEyes: true,
		eyes: [28, 42],
		eyeY: 32,
		body: (
			<>
				<rect
					className={styles.body}
					x='9'
					y='7'
					width='46'
					height='50'
					rx='6'
				/>
				<path
					className={styles.plate}
					d='M14 48h41v9H14q-5 0-5-4.5t5-4.5Z'
				/>
				<path className={styles.seam} d='M17 7v41' />
				<path className={styles.red} d='M43 7h7v14l-3.5-3-3.5 3Z' />
			</>
		),
	},
	floppy: {
		color: '#4b5a86',
		body: (
			<>
				<path
					className={styles.body}
					d='M8 12q0-5 5-5h32l11 11v34q0 5-5 5H13q-5 0-5-5Z'
				/>
				<rect
					className={styles.plate}
					x='19'
					y='7'
					width='24'
					height='11'
					rx='1'
				/>
				<rect
					className={styles.shade}
					x='35'
					y='9'
					width='4'
					height='7'
					rx='1'
				/>
				<rect
					className={styles.screen}
					x='14'
					y='24'
					width='36'
					height='27'
					rx='4'
				/>
			</>
		),
	},
};
