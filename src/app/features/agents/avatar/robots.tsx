import { type RobotName } from './avatar.model.ts';
import { type Drawing } from './bots.tsx';
import { box, disc, draw, line, path } from './shapes.ts';

/* robots that are no role: each is told by its outline first, and then by its colour. They
   keep the lit screen of the bots, so every mood is read on them in the same way */

const EDGE = 'var(--avatar-edge)';
const STEEL = '#9aa3b5';

const head = box('body', 10, 19, 44, 38, 13);
const ears = draw(
	box('shade', 5, 32, 7, 13, 3),
	box('shade', 52, 32, 7, 13, 3),
);
const screen = box('screen', 15.5, 27, 33, 21, 9);
const face = draw(ears, head, screen);

export const ROBOTS: Readonly<Record<RobotName, Drawing>> = {
	television: {
		color: '#c2703d',
		body: draw(
			line(STEEL, 2.6, 'M32 16 20 3M32 16 44 3'),
			box('shade', 15, 53, 6, 8, 2),
			box('shade', 43, 53, 6, 8, 2),
			box('body', 6, 15, 52, 41, 8),
			box('screen', 11, 20, 42, 31, 8),
		),
		eyeY: 35.5,
	},
	cube: {
		color: '#5a7bd8',
		body: draw(
			path('shade', 'M8 20 16 9h40l-8 11Z'),
			path('shade', 'M48 20 56 9v38l-8 11Z'),
			box('body', 8, 19, 41, 39, 3),
			box('screen', 13, 26, 31, 22, 4),
		),
		eyes: [21.5, 35.5],
	},
	dome: {
		color: '#e4e9f2',
		body: draw(
			box('#3b7dd8', 9, 44, 46, 14, 4),
			path('body', 'M9 45V33a23 23 0 0 1 46 0v12Z'),
			line('#3b7dd8', 3, 'M20 17q12-7 24 0'),
			box('screen', 15.5, 26, 33, 17, 8.5),
			box('white', 14, 49, 8, 4, 1),
			disc('red', 46, 51, 2.6),
		),
		eyeY: 34.5,
	},
	visor: {
		color: '#e34f5f',
		body: draw(
			path('body', 'M12 24Q14 7 32 7t20 17v22q0 11-20 13-20-2-20-13Z'),
			line(EDGE, 2.4, 'M32 7v13M26 53h12'),
			path('screen', 'M6 27q26-7 52 0v11q-12 9-26 2-14 7-26-2Z'),
		),
		eyeY: 32,
	},
	lens: {
		color: '#4d5a72',
		body: draw(
			path('limb', 'M32 18V8'),
			disc('mint', 32, 7, 4),
			disc('body', 32, 37, 23),
			disc('#c9d1de', 32, 37, 16.5),
			disc('screen', 32, 37, 13.5),
		),
		eyes: [32],
		eyeY: 37,
	},
	drone: {
		color: '#3d9ad1',
		body: draw(
			line(STEEL, 3, 'M12 28V15M52 28V15'),
			disc('#dfe5ef', 12, 13, 11, 3),
			disc('#dfe5ef', 52, 13, 11, 3),
			path('limb', 'M12 28h40'),
			box('body', 9, 24, 46, 28, 14),
			box('screen', 15.5, 28, 33, 18, 9),
			line(STEEL, 3, 'M18 53v6h-6M46 53v6h6'),
		),
		eyeY: 37,
	},
	rover: {
		color: '#d9973a',
		body: draw(
			path('limb', 'M46 20V8'),
			box('shade', 38, 3, 16, 9, 3),
			disc('mint', 46, 7.5, 2.4),
			box('body', 8, 18, 48, 32, 8),
			box('screen', 14, 23, 34, 20, 7),
			disc('#4b5261', 14, 54, 7),
			disc('#4b5261', 32, 54, 7),
			disc('#4b5261', 50, 54, 7),
		),
		eyes: [24, 38],
		eyeY: 33,
	},
	toaster: {
		color: '#b9c3d3',
		body: draw(
			path(
				'#e2a65a',
				'M17 25V10q0-5 5-5h5q5 0 5 5v15ZM34 25V10q0-5 5-5h4q5 0 5 5v15Z',
			),
			box('shade', 55, 30, 6, 6, 2),
			box('body', 8, 20, 48, 37, 11),
			screen,
			line(EDGE, 2.4, 'M15 23.5h34'),
		),
	},
	beacon: {
		color: '#4f6bb5',
		body: draw(
			line('#ff8a8a', 2.6, 'M12 10 7 7M52 10l5-3M14 4l-3-3M50 4l3-3'),
			path('red', 'M20 20V14a12 11 0 0 1 24 0v6Z'),
			line('#ffd0d0', 2.4, 'M26 14q0-5 5-6'),
			face,
		),
	},
	diver: {
		color: '#c98b2f',
		body: draw(
			box('shade', 3, 31, 9, 14, 4),
			box('shade', 52, 31, 9, 14, 4),
			disc('body', 32, 35, 23, 24),
			box('gold', 25, 6, 14, 7, 3),
			disc('gold', 32, 36, 17.5),
			disc('screen', 32, 36, 14.5),
			box('shade', 15, 55, 34, 6, 3),
		),
		eyes: [26, 38],
		eyeY: 36,
	},
	mecha: {
		color: '#dfe5ef',
		body: draw(
			path('gold', 'M32 20 8 2l14 20ZM32 20 56 2 42 22Z'),
			path('body', 'M12 22 22 13h20l10 9 3 22-12 14H21L9 44Z'),
			path('red', 'M28 12h8l-1 9h-6Z'),
			path('screen', 'M13 28 32 32l19-4 2 11-13 5H24l-13-5Z'),
			path('red', 'M27 51h10l-3 7h-4Z'),
		),
		eyeY: 37,
	},
	samurai: {
		color: '#a8323e',
		body: draw(
			path('gold', 'M14 5q3 13 18 13T50 5q8 19-18 20Q6 24 14 5Z'),
			path('shade', 'M4 45q-1-28 28-28t28 28l-9 5V34H13v16Z'),
			box('body', 12, 24, 40, 34, 12),
			box('screen', 15.5, 29, 33, 19, 7),
			path('gold', 'M28 17h8l-1.5 6h-5Z'),
		),
		eyeY: 38.5,
	},
	knight: {
		color: '#93a0b5',
		body: draw(
			path('red', 'M32 14Q30 1 46 2q10 2 11 13-10-7-25-1Z'),
			path('body', 'M10 34Q10 11 32 11t22 23v13q-8 11-22 13-14-2-22-13Z'),
			path('screen', 'M12 31h40v12H12Z'),
			line(EDGE, 2.4, 'M32 11v20M26 49v4M32 49v5M38 49v4'),
		),
		eyeY: 37,
	},
	windup: {
		color: '#e0a02e',
		body: draw(
			line(STEEL, 4, 'M53 36h5'),
			disc('gold', 59, 29.5, 4, 6),
			disc('gold', 59, 42.5, 4, 6),
			box('shade', 18, 55, 10, 6, 2),
			box('shade', 36, 55, 10, 6, 2),
			box('body', 8, 14, 46, 43, 6),
			box('screen', 14, 21, 34, 20, 5),
			line(EDGE, 2.6, 'M20 48h22'),
		),
		eyes: [24, 38],
		eyeY: 31,
	},
	propeller: {
		color: '#d64f9b',
		body: draw(
			path('gold', 'M32 8Q22-1 12 5q9 7 20 3ZM32 8q10-9 20-3-9 7-20 3Z'),
			line(STEEL, 3, 'M32 9v6'),
			ears,
			head,
			path('#ffd34d', 'M14 25Q16 13 32 13t18 12Z'),
			path('#4aa8e8', 'M25 25q0-9 7-12 7 3 7 12Z'),
			box('screen', 15.5, 28, 33, 21, 9),
		),
		eyeY: 38.5,
	},
	gardener: {
		color: '#5fa84a',
		body: draw(
			line('#3b7a35', 3, 'M32 20V11'),
			path(
				'mint',
				'M32 12Q30 1 16 3q1 11 16 9ZM32 12q2-9 15-8-1 10-15 8Z',
			),
			face,
		),
	},
	radio: {
		color: '#a85b43',
		body: draw(
			line(STEEL, 2.6, 'M46 18 56 3'),
			line(EDGE, 3.4, 'M16 18v-5q0-3 3-3h18q3 0 3 3v5'),
			box('body', 6, 17, 52, 40, 7),
			box('screen', 11, 22, 42, 18, 5),
			line('#ffe2b8', 2, 'M13 46h20M13 50h20M13 54h20'),
			disc('gold', 46, 48.5, 5),
		),
		eyeY: 31,
	},
	orbiter: {
		color: '#e5e9f1',
		body: draw(
			path('#3667b5', 'M1 27h13v22H1ZM50 27h13v22H50Z'),
			line(
				'#a9c6f2',
				1.4,
				'M1 34.5h13M1 41.5h13M7.5 27v22M50 34.5h13M50 41.5h13M56.5 27v22',
			),
			path('limb', 'M32 18v-6'),
			path('gold', 'M22 4a10 9 0 0 0 20 0Z'),
			box('body', 13, 17, 38, 42, 8),
			box('screen', 16, 26, 32, 22, 6),
		),
		eyeY: 37,
	},
	submarine: {
		color: '#f0b429',
		body: draw(
			line(EDGE, 5, 'M34 18V6h9'),
			box('shade', 23, 13, 21, 10, 3),
			path('shade', 'M54 38l8-9v18Z'),
			box('body', 4, 20, 53, 36, 18),
			box('screen', 11, 27, 37, 20, 10),
		),
		eyes: [22, 37],
		eyeY: 37,
	},
	lantern: {
		color: '#3f4a5f',
		body: draw(
			line(STEEL, 3, 'M22 14q0-11 10-11t10 11'),
			path('body', 'M20 12h24l6 9H14Z'),
			box('body', 11, 51, 42, 8, 3),
			box('#ffd977', 14, 20, 36, 32, 5),
			line(EDGE, 2.4, 'M14 20v32M50 20v32'),
		),
		eyeY: 36,
		hasDarkEyes: true,
	},
	hexagon: {
		color: '#8a5bd1',
		body: draw(
			path('limb', 'M32 10V4'),
			disc('mint', 32, 4, 3),
			path('body', 'M32 8 55 21v27L32 61 9 48V21Z'),
			path('screen', 'M20 25h24l6 9-6 10H20l-6-10Z'),
		),
		eyeY: 34.5,
	},
	capsule: {
		color: '#e6544f',
		body: draw(
			box('#f3f5f9', 13, 4, 38, 57, 19),
			path('body', 'M13 34V23a19 19 0 0 1 38 0v11Z'),
			box('screen', 16, 24, 32, 20, 9),
			line('#ffc9c6', 2.4, 'M21 17q3-6 8-7'),
		),
		eyeY: 34,
	},
	hatchling: {
		color: '#f1e3c6',
		body: draw(
			path('body', 'M32 4q22 9 22 34 0 22-22 22T10 38Q10 13 32 4Z'),
			line('#c4a777', 2.4, 'm23 19 5-4 4 5 5-5 4 5'),
			box('screen', 15.5, 28, 33, 20, 9),
		),
		eyeY: 38,
	},
	cloudlet: {
		color: '#8fc4f2',
		body: draw(
			path(
				'body',
				'M17 54Q4 54 4 42q0-10 10-12 1-15 16-17 13 0 17 12 13 0 13 14 0 15-14 15Z',
			),
			box('screen', 14, 30, 33, 19, 9),
		),
		eyes: [23.5, 37.5],
		eyeY: 39.5,
	},
	volt: {
		color: '#3e4660',
		body: draw(path('gold', 'M36 0 20 14h9l-4 10 18-14h-9Z'), face),
	},
	gamer: {
		color: '#22b07d',
		body: draw(
			line('#2d3346', 6, 'M8 36Q8 9 32 9t24 27'),
			head,
			screen,
			box('#ff4fa0', 2, 29, 11, 19, 5),
			box('#ff4fa0', 51, 29, 11, 19, 5),
			line('#2d3346', 3, 'M7 47q1 10 12 10'),
			disc('#2d3346', 21, 57, 3.4),
		),
	},
	pirate: {
		color: '#6d7a90',
		body: draw(
			ears,
			head,
			screen,
			path('#2a2e3a', 'M4 24Q9 5 32 4q23 1 28 20-28-9-56 0Z'),
			disc('white', 32, 12, 3.6, 3.2),
			line('#f4f7fb', 2, 'M25 17l14-3M25 14l14 3'),
			line('#f4f7fb', 2, 'M16 29l12 6'),
			disc('#2a2e3a', 25, 37.5, 6),
		),
		eyes: [39],
	},
	cowboy: {
		color: '#4b86a8',
		body: draw(
			face,
			path(
				'#9b6335',
				'M2 19q6 5 14 3L20 5q5-4 12 0 7-4 12 0l4 17q8 2 14-3-5 9-30 9T2 19Z',
			),
			line('#f4d06f', 3, 'M17 18q15 4 30 0'),
		),
		eyeY: 39,
	},
	graduate: {
		color: '#7a6bd8',
		body: draw(
			face,
			path('#2b2f40', 'M16 14v10q16 6 32 0V14Z'),
			path('#3a4058', 'M32 3 62 13 32 23 2 13Z'),
			line('#ffc23d', 2.4, 'M32 13l22 3v10'),
			disc('gold', 54, 28, 2.6),
		),
		eyeY: 38.5,
	},
	partygoer: {
		color: '#2ba8b8',
		body: draw(
			path('#ff6fa8', 'M32 0 45 22H19Z'),
			line('#ffe27a', 3, 'M27 9l10 3M23 16l17 4'),
			disc('gold', 32, 2, 3.4),
			face,
		),
	},
	angel: {
		color: '#e9eef7',
		body: draw(
			path(
				'white',
				'M11 32Q0 24 1 40q1 10 11 9ZM53 32q11-8 10 8-1 10-11 9Z',
			),
			line('#ffc23d', 3.4, 'M20 9q0-4.5 12-4.5T44 9q0 4.5-12 4.5T20 9Z'),
			head,
			screen,
		),
	},
	imp: {
		color: '#c43140',
		body: draw(
			path(
				'gold',
				'M16 24Q5 17 8 4q5 10 16 14ZM48 24Q59 17 56 4 51 14 40 18Z',
			),
			line(EDGE, 3, 'M52 54q9 2 8-7'),
			path('shade', 'm56 47 4-6 4 6Z'),
			head,
			screen,
		),
	},
	builder: {
		color: '#5c7285',
		body: draw(
			face,
			path('gold', 'M11 23Q12 5 32 5t21 18Z'),
			box('gold', 6, 20, 52, 6, 3),
			line('#a86f00', 2.4, 'M26 6v13M38 6v13'),
		),
		eyeY: 38.5,
	},
	firefighter: {
		color: '#3e4a63',
		body: draw(
			face,
			path('red', 'M12 23Q12 5 32 3q20 2 20 20Z'),
			path('red', 'M4 27q3-7 28-7t28 7Q32 22 4 27Z'),
			path('gold', 'M26 9h12v7q0 5-6 7-6-2-6-7Z'),
		),
		eyeY: 38.5,
	},
	miner: {
		color: '#8b6a4a',
		body: draw(
			path('#fff3b8', 'M30 11 6 1v16Z'),
			face,
			path('shade', 'M10 24Q12 7 32 7t22 17Z'),
			disc('#ffe680', 32, 14, 6),
			disc('white', 32, 14, 2.6),
		),
	},
	magnet: {
		color: '#d8424e',
		body: draw(
			line(EDGE, 11, 'M18 5v7q0 9 14 9t14-9V5'),
			line('#d8424e', 8, 'M18 5v7q0 9 14 9t14-9V5'),
			line('#e6ebf4', 8, 'M18 3v2M46 3v2'),
			face,
		),
	},
	alarm: {
		color: '#3aa6a0',
		body: draw(
			disc('gold', 15, 14, 9, 7.5),
			disc('gold', 49, 14, 9, 7.5),
			line(STEEL, 3, 'M32 14V6M27 5h10M17 54l-5 7M47 54l5 7'),
			disc('body', 32, 36, 23),
			disc('screen', 32, 36, 17.5),
			line('#8fe5df', 2, 'M32 21v3M32 48v3M17 36h2M45 36h2'),
		),
		eyes: [26, 38],
		eyeY: 36,
	},
	dandy: {
		color: '#5a6b86',
		body: draw(
			face,
			box('#23283a', 18, 1, 28, 20, 3),
			box('#c43a54', 18, 14, 28, 5),
			box('#23283a', 10, 19, 44, 5, 2.5),
			disc('lensRim', 39, 38.5, 8),
			line('#ffc23d', 1.8, 'M46 43q5 5 3 13'),
		),
		eyeY: 38.5,
	},
	punk: {
		color: '#4c4f66',
		body: draw(
			path('#ff4fa0', 'M20 22 17 8l7 6 1-12 7 9 7-9 1 12 7-6-3 14Z'),
			face,
			line(STEEL, 2, 'M55 46v5M8 46v5'),
		),
	},
	bunnybot: {
		color: '#b58ee0',
		body: draw(
			box('body', 15, 1, 11, 25, 5.5),
			box('body', 38, 1, 11, 25, 5.5),
			box('screen', 18.5, 6, 4, 14, 2),
			box('screen', 41.5, 6, 4, 14, 2),
			head,
			screen,
			path('pink', 'M29.5 51h5L32 54Z'),
		),
	},
	catbot: {
		color: '#4aa3c7',
		body: draw(
			path('body', 'M12 28 11 6l15 14ZM52 28 53 6 38 20Z'),
			path('screen', 'M15 20 14.5 13l6 6ZM49 20l.5-7-6 6Z'),
			head,
			screen,
			line(EDGE, 2.2, 'M3 38l8 2M3 47l8-2M61 38l-8 2M61 47l-8-2'),
		),
	},
	spider: {
		color: '#5b4a8a',
		body: draw(
			line(
				EDGE,
				3.6,
				'M14 28 5 18 2 24M12 37H3l-2 7M14 46l-8 5v8M50 28l9-10 3 6M52 37h9l2 7M50 46l8 5v8',
			),
			disc('body', 32, 37, 22, 20),
			box('screen', 15, 27, 34, 20, 10),
			disc('red', 25, 22, 1.8),
			disc('red', 39, 22, 1.8),
		),
		eyeY: 37,
	},
	tank: {
		color: '#6d8b4e',
		body: draw(
			line(EDGE, 6, 'M44 16h16'),
			box('body', 16, 7, 30, 16, 7),
			box('body', 10, 18, 44, 30, 8),
			box('screen', 15.5, 23, 33, 19, 7),
			box('#3e4433', 4, 45, 56, 15, 7.5),
			disc('#a3ad8f', 14, 52.5, 4),
			disc('#a3ad8f', 26, 52.5, 4),
			disc('#a3ad8f', 38, 52.5, 4),
			disc('#a3ad8f', 50, 52.5, 4),
		),
		eyeY: 32.5,
	},
	saucer: {
		color: '#8b97ac',
		body: draw(
			path('screen', 'M13 38Q13 9 32 9t19 29Z'),
			line('#c8f3ff', 2.2, 'M20 24q2-8 8-10'),
			disc('body', 32, 43, 30, 11),
			disc('gold', 14, 44, 3),
			disc('mint', 32, 48, 3),
			disc('gold', 50, 44, 3),
			line(STEEL, 3, 'M22 53l-4 7M42 53l4 7'),
		),
		eyeY: 29,
	},
	printer: {
		color: '#6b7fa3',
		body: draw(
			box('white', 17, 3, 30, 22, 2),
			line('#a9b4c6', 2, 'M22 8h20M22 13h14'),
			box('body', 6, 18, 52, 32, 8),
			box('screen', 13, 23, 38, 18, 6),
			path('white', 'M16 45h32v16H16Z'),
			line('#a9b4c6', 2, 'M21 51h22M21 56h14'),
		),
		eyeY: 32,
	},
	rack: {
		color: '#46546e',
		body: draw(
			box('body', 9, 3, 46, 14, 4),
			box('body', 9, 47, 46, 14, 4),
			box('body', 9, 17, 46, 30, 4),
			box('screen', 13, 21, 38, 22, 5),
			disc('mint', 17, 10, 2.2),
			disc('gold', 24, 10, 2.2),
			disc('mint', 17, 54, 2.2),
			disc('mint', 24, 54, 2.2),
			line(STEEL, 2.4, 'M34 10h15M34 54h15'),
		),
		eyeY: 32,
	},
	chip: {
		color: '#2f8f6b',
		body: draw(
			line(
				'#d9b45a',
				4,
				'M20 4v8M32 4v8M44 4v8M20 52v8M32 52v8M44 52v8M4 20h8M4 32h8M4 44h8M52 20h8M52 32h8M52 44h8',
			),
			box('body', 10, 10, 44, 44, 6),
			box('screen', 15.5, 21, 33, 22, 5),
			disc('gold', 17, 17, 1.8),
		),
		eyeY: 32,
	},
	battery: {
		color: '#4aa84f',
		body: draw(
			box('shade', 24, 3, 16, 9, 3),
			box('#3b4252', 12, 9, 40, 51, 8),
			box('body', 16, 25, 32, 31, 4),
			box('screen', 16, 19, 32, 21, 6),
			path('gold', 'M34 41l-7 7h4l-2 6 7-7h-4Z'),
		),
		eyeY: 29.5,
	},
	phone: {
		color: '#39405a',
		body: draw(
			box('body', 14, 2, 36, 59, 8),
			box('screen', 18, 9, 28, 43, 4),
			line(STEEL, 2.4, 'M28 56.5h8'),
			line('#6fe0ff', 2, 'M24 45h16'),
		),
		eyes: [26, 38],
		eyeY: 28,
	},
	camera: {
		color: '#cf5d74',
		body: draw(
			box('shade', 22, 8, 20, 12, 4),
			box('gold', 46, 12, 9, 6, 2),
			box('body', 5, 16, 54, 40, 9),
			disc('#e2e7f0', 32, 36, 17.5),
			disc('screen', 32, 36, 14.5),
			disc('white', 12, 23, 2.4),
		),
		eyes: [26, 38],
		eyeY: 36,
	},
	speaker: {
		color: '#454c63',
		body: draw(
			box('body', 11, 3, 42, 58, 8),
			box('screen', 16, 8, 32, 19, 7),
			disc('#c9d1de', 32, 43, 13),
			disc('shade', 32, 43, 10),
			disc('gold', 32, 43, 4),
		),
		eyeY: 17.5,
	},
	cassette: {
		color: '#e07b39',
		body: draw(
			box('body', 4, 12, 56, 42, 6),
			box('#fbe7c6', 9, 17, 46, 9, 2),
			line('#c2703d', 2, 'M13 21.5h28'),
			box('screen', 12, 28, 40, 17, 8.5),
			path('shade', 'M17 54l3-7h24l3 7Z'),
		),
		eyes: [23, 41],
		eyeY: 36.5,
	},
	robodog: {
		color: '#c79a5b',
		body: draw(
			path(
				'shade',
				'M14 18Q2 14 3 36q1 9 9 6ZM50 18q12-4 11 18-1 9-9 6Z',
			),
			box('body', 11, 14, 42, 43, 12),
			box('screen', 15.5, 21, 33, 19, 8),
			disc('#2a2e3a', 32, 46, 4.4, 3.2),
			line('#2a2e3a', 2.2, 'M32 49v3'),
			disc('red', 32, 60, 3),
		),
		eyeY: 30.5,
	},
	owlbot: {
		color: '#7c6a55',
		body: draw(
			path('body', 'M10 22 8 6l14 7h20l14-7-2 16v20q0 18-22 18T10 42Z'),
			disc('#d7dde8', 22, 32, 12),
			disc('#d7dde8', 42, 32, 12),
			disc('screen', 22, 32, 9),
			disc('screen', 42, 32, 9),
			path('gold', 'M28 41h8l-4 8Z'),
		),
		eyes: [22, 42],
		eyeY: 32,
	},
	triclops: {
		color: '#2fa36b',
		body: draw(
			line(EDGE, 3, 'M18 20 12 8M32 18V6M46 20l6-12'),
			disc('gold', 12, 7, 3.4),
			disc('gold', 32, 5, 3.4),
			disc('gold', 52, 7, 3.4),
			box('body', 7, 18, 50, 39, 14),
			box('screen', 11.5, 26, 41, 22, 10),
		),
		eyes: [20, 32, 44],
		eyeY: 37,
	},
	bucket: {
		color: '#a7b1c2',
		body: draw(
			path('limb', 'M12 18Q14 2 32 2t20 16'),
			path('body', 'M8 16h48l-6 44H14Z'),
			line(EDGE, 2.6, 'M9 22h46'),
			path('screen', 'M14 27h36l-2.5 20h-31Z'),
			disc('#c98b5b', 45, 53, 3),
		),
		eyeY: 37,
	},
	postbot: {
		color: '#d6404a',
		body: draw(
			box('shade', 26, 54, 12, 8),
			path('body', 'M8 56V28q0-20 24-20t24 20v28Z'),
			box('screen', 14, 23, 36, 19, 8),
			box('#2a2e3a', 17, 46, 30, 4.5, 2),
			path('white', 'M23 48v-4h18v4Z'),
			line('#ffc23d', 3, 'M57 40V26h5'),
		),
		eyeY: 32.5,
	},
	mixer: {
		color: '#d98cae',
		body: draw(
			path('body', 'M10 12q0-8 10-8h24q14 0 14 12T46 28H10Z'),
			box('shade', 25, 27, 10, 6, 2),
			path('#dfe5ef', 'M9 34h42q0 26-21 26T9 34Z'),
			box('screen', 13, 8, 34, 16, 8),
			line(STEEL, 2.4, 'M22 42q8 6 16 0'),
		),
		eyes: [23, 37],
		eyeY: 16,
	},
};
