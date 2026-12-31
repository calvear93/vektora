// new figures, in the square of 64 of the bots. Each has a body, two eyes and the moods of today
const p = (d, more = 'class="body"') => `<path ${more} d="${d}"/>`;
const c = (x, y, r, more = 'class="body"') => `<circle ${more} cx="${x}" cy="${y}" r="${r}"/>`;
const e = (x, y, rx, ry, more = 'class="body"') => `<ellipse ${more} cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"/>`;
const r = (x, y, w, h, rx, more = 'class="body"') => `<rect ${more} x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
const PINK = 'fill="#f7a8b8"', INK = 'fill="none" stroke="#23262e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"', SKIN = 'fill="#f3c9a5" stroke="#a9744c" stroke-width="1.6"';
const pixels = (rows) => rows.map((row, y) => [...row].map((k, x) => k === '.' ? '' : `<rect x="${6 + x * 4}" y="${8 + y * 4}" width="4.1" height="4.1" ${k === '#' ? 'fill="var(--avatar-body)"' : k === 'o' ? 'fill="var(--avatar-ink)"' : k === 'w' ? 'fill="#f4f7fb"' : 'fill="var(--avatar-edge)"'}/>`).join('')).join('');
window.FAMILIES = [
	{ id: 'bots', name: 'Bots', about: 'Los 16 de hoy, uno por rol.', now: true },
	{ id: 'animales', name: 'Animales', about: 'Los más fáciles de distinguir de un vistazo.', of: {
		gato: { c: '#7c8aa5', dark: 1, b: p('M13 30 12 9l14 9ZM51 30l1-21-14 9Z') + p('M16 21l-.5-6 6 4ZM48 21l.5-6-6 4Z', PINK) + r(9, 17, 46, 40, 19) + p('M30 45h4l-2 2.6Z', PINK) + p('M32 47.6q-2.6 4-5.6 1.4M32 47.6q2.6 4 5.6 1.4M4 42l8 1.4M4 49l8-1M60 42l-8 1.4M60 49l-8-1', INK) },
		zorro: { c: '#e8762d', dark: 1, b: p('M10 32 9 7l17 13ZM54 32l1-25-17 13Z') + p('M7 32Q9 17 32 17t25 15Q50 57 32 58 14 57 7 32Z') + p('M9 38q9 0 15 8 4 6 8 6t8-6q6-8 15-8-6 18-23 20Q15 56 9 38Z', 'fill="#fff4e8"') + e(32, 50, 3.6, 2.8, 'fill="#23262e"') },
		buho: { c: '#8a6242', dark: 1, b: p('M12 26 10 8l15 9h14l15-9-2 18q5 32-20 32T12 26Z') + c(23.5, 34, 11, 'fill="#fff4e0" stroke="var(--avatar-edge)" stroke-width="1.6"') + c(40.5, 34, 11, 'fill="#fff4e0" stroke="var(--avatar-edge)" stroke-width="1.6"') + p('M28.500 42h7L32 49Z', 'class="gold"'), eyes: [24, 40], y: 34 },
		panda: { c: '#e9edf3', b: c(14, 17, 8.5, 'fill="#2b2f38"') + c(50, 17, 8.5, 'fill="#2b2f38"') + r(8, 14, 48, 43, 21) + e(23, 37, 8, 9.5, 'fill="#2b2f38" transform="rotate(18 23 37)"') + e(41, 37, 8, 9.5, 'fill="#2b2f38" transform="rotate(-18 41 37)"') + e(32, 47.5, 3.4, 2.4, 'fill="#2b2f38"') },
		conejo: { c: '#c9b8e8', dark: 1, b: r(15, 2, 12, 30, 6) + r(37, 2, 12, 30, 6) + r(18.500, 7, 5, 20, 2.5, PINK) + r(40.500, 7, 5, 20, 2.5, PINK) + r(10, 22, 44, 36, 18) + p('M30 46h4l-2 2.4Z', PINK) + r(28.5, 50, 7, 6, 1.5, 'class="plate"') },
		rana: { c: '#4fb35c', dark: 1, b: c(19, 19, 11) + c(45, 19, 11) + r(6, 22, 52, 34, 17) + c(19, 19, 7.5, 'fill="#fff"') + c(45, 19, 7.5, 'fill="#fff"') + p('M18 42q14 10 28 0', INK), eyes: [19, 45], y: 19 },
		pinguino: { c: '#34466b', dark: 1, b: e(32, 34, 23, 25) + p('M32 27q-5-7-12-4t-5 14q2 18 17 19 15-1 17-19 2-11-5-14t-12 4Z', 'fill="#f7f9fc"') + p('M27 43h10l-5 6Z', 'class="gold"') },
		oso: { c: '#a0673f', dark: 1, b: c(14, 18, 8.5) + c(50, 18, 8.5) + c(14, 18, 4, PINK) + c(50, 18, 4, PINK) + r(8, 14, 48, 43, 21) + e(32, 48, 10, 7.5, 'fill="#f1d7bb"') + e(32, 45.5, 3.4, 2.4, 'fill="#23262e"') },
	} },
	{ id: 'criaturas', name: 'Criaturas', about: 'Divertidas, con siluetas muy distintas.', of: {
		fantasma: { c: '#cfd8ef', dark: 1, b: p('M10 56V31q0-23 22-23t22 23v25l-7.300-5-7.300 5-7.400-5-7.400 5-7.300-5Z') + e(17, 45, 3.4, 2, PINK) + e(47, 45, 3.4, 2, PINK) },
		pulpo: { c: '#d0569c', dark: 1, b: p('M10 32Q10 8 32 8t22 24v12q0 5 4 6-1 7-8 6-3 4-8 0-5 4-10 0-5 4-10 0-5 4-8 0-7 1-8-6 4-1 4-6Z') + c(20, 20, 2.4, 'fill="#fff" opacity=".45"') + c(28, 15, 1.8, 'fill="#fff" opacity=".45"') + p('M28 47q4 3 8 0', INK) },
		marciano: { c: '#8bd450', b: p('M20 18 14 6M44 18l6-12', 'class="limb"') + c(14, 6, 3.4, 'class="gold"') + c(50, 6, 3.4, 'class="gold"') + p('M32 13q25 0 24 18-2 18-24 27Q10 49 8 31q-1-18 24-18Z') + e(22, 35, 9, 7, 'class="screen" transform="rotate(20 22 35)"') + e(42, 35, 9, 7, 'class="screen" transform="rotate(-20 42 35)"'), eyes: [22, 42], y: 35 },
		ciclope: { c: '#8b5cf6', dark: 1, b: p('M15 20 9 7l14 6ZM49 20l6-13-14 6Z', 'class="plate"') + r(9, 13, 46, 44, 18) + c(32, 32, 13, 'class="plate"') + p('M22 50h20l-3 3-3-3-4 3-4-3-3 3Z', 'fill="#fff"'), eyes: [32], y: 32 },
		gelatina: { c: '#2fb7b0', dark: 1, b: p('M8 50Q6 16 32 14q26 2 24 36 0 7-7 7H15q-7 0-7-7Z') + e(20, 25, 5, 3, 'fill="#fff" opacity=".55" transform="rotate(-32 20 25)"') + p('M28 47q4 4 8 0', INK) },
		dragon: { c: '#d9483b', dark: 1, b: p('M14 22 8 5l15 10ZM50 22 56 5 41 15Z', 'class="gold"') + p('M27 14l5-9 5 9Z', 'class="gold"') + r(9, 14, 46, 43, 18) + e(32, 49, 14, 7, 'fill="#ffd9a8"') + c(27.5, 48, 1.5, 'fill="#23262e"') + c(36.5, 48, 1.5, 'fill="#23262e"') },
	} },
	{ id: 'personajes', name: 'Personajes', about: 'Un oficio cada uno.', of: {
		medico: { c: '#2f8f9d', dark: 1, b: r(11, 18, 42, 40, 18, SKIN) + p('M9 27Q9 7 32 7t23 20q-23-7-46 0Z') + p('M32 11v9M27.500 15.500h9', 'fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"') + p('M28 49q4 3 8 0', INK) },
		astronauta: { c: '#dfe6f0', b: r(5, 30, 7, 14, 3, 'class="shade"') + r(52, 30, 7, 14, 3, 'class="shade"') + c(32, 34, 24) + r(13, 23, 38, 26, 13, 'class="screen"') + p('M19 30q4-4 9-4', 'fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".5"') },
		ninja: { c: '#39404f', b: r(9, 11, 46, 46, 20) + r(13, 29, 38, 16, 8, SKIN) + p('M9 22q23-6 46 0v6q-23-6-46 0Z', 'class="red"') + p('M54 22l8-3-2 6 3 4-9-1Z', 'class="red"'), ink: 1 },
		mago: { c: '#5b4bc4', dark: 1, b: r(12, 24, 40, 32, 16, SKIN) + p('M14 46q4 14 18 16 14-2 18-16-8 6-18 4-10 2-18-4Z', 'fill="#eef1f6" stroke="#9aa3b5" stroke-width="1.4"') + p('M5 29q27-9 54 0L41 22 36 2 21 21Z') + p('M32 11l1.600 3.300 3.600.5-2.600 2.500.6 3.600-3.200-1.700-3.200 1.700.6-3.600-2.600-2.500 3.600-.5Z', 'class="gold"'), y: 38 },
		detective: { c: '#9b6b43', dark: 1, b: r(12, 22, 40, 35, 16, SKIN) + p('M4 28q28-8 56 0-6-5-12-6Q46 7 38 9q-6 3-12 0-8-2-10 13-6 1-12 6Z') + p('M16 22q16-4 32 0', 'fill="none" stroke="#2b2f38" stroke-width="3.4"') + c(39, 38, 8, 'fill="#dff3ff" fill-opacity=".5" stroke="#2b2f38" stroke-width="2"') + p('M27 50h10', INK) },
		chef: { c: '#e2574c', dark: 1, b: r(12, 23, 40, 35, 16, SKIN) + p('M15 26V17q-7-2-4-9 4-5 9-2 5-6 12-4 7-2 12 4 6-3 9 2 3 7-4 9v9q-17-5-34 0Z', 'class="plate"') + p('M20 58q12-8 24 0l-3 4H23Z') + p('M25 47q7-4 14 0-3 3-7 1-4 2-7-1Z', 'fill="#6b4a33"') },
	} },
	{ id: 'pixel', name: 'Píxel', about: 'De juego antiguo; combinan con la terminal.', of: {
		invasor: { c: '#57c46a', b: pixels(['..#.....#..', '...#...#...', '..#######..', '.#########.', '###########', '##ooo.ooo##'.replace('.', '#'), '##ooo#ooo##', '##ooo#ooo##', '###########', '#.#######.#', '#.#.....#.#', '...##.##...'].map((x) => `.${x}.`)), eyes: [22, 42], y: 35 },
		espectro: { c: '#5b8def', b: pixels(['....#####....', '..#########..', '.###########.', '.###########.', '#############', '##oooo#oooo##', '##oooo#oooo##', '##oooo#oooo##', '#############', '#############', '#############', '##.###.###.##', '#...#...#...#']), eyes: [22, 42], y: 34 },
		felino: { c: '#f0a43a', b: pixels(['.#.........#.', '.##.......##.', '.###.....###.', '.###########.', '#############', '##ooo###ooo##', '##ooo###ooo##', '##ooo###ooo##', '######-######', '#####-#-#####', '.###########.', '..#########..']), eyes: [20, 44], y: 34 },
		corazon: { c: '#e5486d', b: pixels(['..###...###..', '.#####.#####.', '#############', '#w###########', '##oooo#oooo##', '##oooo#oooo##', '##oooo#oooo##', '.###########.', '..#########..', '...#######...', '....#####....', '.....###.....']), eyes: [22, 42], y: 30 },
		calavera: { c: '#dfe4ee', b: pixels(['...#######...', '..#########..', '.###########.', '#############', '#############', '#oooo###oooo#', '#oooo###oooo#', '#oooo###oooo#', '######-######', '.####---####.', '..#########..', '..#.#.#.#.#..']), eyes: [18, 46], y: 34 },
		consola: { c: '#8a93a6', b: pixels(['.###########.', '#############', '#ooooooooooo#', '#ooooooooooo#', '#ooooooooooo#', '#ooooooooooo#', '#ooooooooooo#', '#ooooooooooo#', '#############', '##-#######w##', '#---####w####', '##-##########', '.###########.']), eyes: [23, 41], y: 28 },
	} },
	{ id: 'objetos', name: 'Objetos', about: 'Discretos, para quien no quiere una cara de animal o persona.', of: {
		taza: { c: '#c9764a', dark: 1, b: p('M25 13q-4-4 0-9M36 13q-4-4 0-9', 'fill="none" stroke="#9aa3b5" stroke-width="2.6" stroke-linecap="round"') + p('M50 28h4q8 0 8 9t-8 9h-6', 'fill="none" stroke="var(--avatar-edge)" stroke-width="5"') + p('M8 19h44v27q0 11-11 11H19Q8 57 8 46Z') + e(30, 20, 22, 4.500, 'fill="#4a2c1b"'), eyes: [23, 37], y: 37 },
		cactus: { c: '#3f9d62', dark: 1, b: p('M17 34H11q-6 0-6-7v-5M47 30h6q6 0 6-7v-4', 'fill="none" stroke="var(--avatar-edge)" stroke-width="8" stroke-linecap="round"') + r(16, 6, 32, 46, 16) + p('M32 5l2 3 4-1-1 4-5 1-5-1-1-4 4 1Z', PINK) + p('M12 47h40l-4 13H16Z', 'fill="#c9764a" stroke="#7e4526" stroke-width="1.6"'), y: 28 },
		ampolleta: { c: '#f2c237', dark: 1, b: p('M32 4q21 0 21 21 0 10-8 17-2 3-2 6H21q0-3-2-6-8-7-8-17Q11 4 32 4Z') + p('M22 50h20M23 55h18M27 60h10', 'fill="none" stroke="#6b7688" stroke-width="4" stroke-linecap="round"'), y: 27 },
		cohete: { c: '#e6ebf4', b: p('M18 36 6 50l12 2ZM46 36l12 14-12 2Z', 'class="red"') + p('M26 54l6 9 6-9Z', 'class="gold"') + p('M32 2q16 12 16 34 0 11-5 18H21q-5-7-5-18Q16 14 32 2Z') + r(18, 24, 28, 17, 8.500, 'class="screen"'), eyes: [26, 38], y: 32.5 },
		libro: { c: '#3b7dd8', dark: 1, b: r(9, 7, 46, 50, 6) + p('M14 48h41v9H14q-5 0-5-4.500t5-4.500Z', 'class="plate"') + p('M17 7v41', 'class="seam"') + p('M43 7h7v14l-3.500-3-3.500 3Z', 'class="red"'), eyes: [28, 42], y: 32 },
		disquete: { c: '#4b5a86', b: p('M8 12q0-5 5-5h32l11 11v34q0 5-5 5H13q-5 0-5-5Z') + r(19, 7, 24, 11, 1, 'class="plate"') + r(35, 9, 4, 7, 1, 'class="shade"') + r(14, 24, 36, 27, 4, 'class="screen"') },
	} },
];
