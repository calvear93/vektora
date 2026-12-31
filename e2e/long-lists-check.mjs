#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the lists that grow:
 * a folder of 10,000 files, a history of 5,000 commits, 3,000 changes, 2,000 branches, a
 * text in 1,000 lines, 200 runs and the lists of the settings. Few rows are drawn, the
 * keyboard goes from one end to the other, a fast scroll shows no gap, and the focus is
 * not lost. The core is imitated (src/app/ipc/ipc.browser.ts), with more in it.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/long-lists-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, showFiles, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const results = [];
const problems = [];

/** How many of each there are, and the most rows a list may have in the page. */
const FILES = 10_000;
const COMMITS = 5000;
const CHANGES = 3000;
const BRANCHES = 2000;
const MOST_DRAWN = 90;

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

/** Puts a lot in the core the page imitates, before anything of it is read. */
const fill = async ({ branches, changes, commits, files }) => {
	// the module as the page has it: the dev server names it by when it last changed
	const name = performance
		.getEntriesByType('resource')
		.map((entry) => entry.name)
		.find((each) => /\/ipc\/ipc\.ts(?:\?|$)/u.test(each));

	if (!name)
		throw new Error('It needs the dev server: a built app has no modules');

	const { ipc } = await import(name);
	const core = ipc();
	const { list } = core.files;
	const { status } = core.git;
	const five = (index) => String(index).padStart(5, '0');
	const hashOf = (index) => index.toString(16).padStart(8, '0').repeat(5);
	// two lines of history side by side, which part and meet every ten
	const history = Array.from({ length: commits }, (_, index) => ({
		author: index % 3 ? 'You' : 'Ana',
		date: new Date(Date.UTC(2026, 11, 20) - index * 3.6e6).toISOString(),
		hash: hashOf(index + 1),
		refs: index === 0 ? ['HEAD', 'main'] : [],
		subject: `feat: change ${five(index)}`,
		parents: [
			index % 10 === 0 ? [1, 5] : index % 10 === 4 ? [6] : [1],
		][0].flatMap((step) =>
			index + step < commits ? [hashOf(index + step + 1)] : [],
		),
	}));
	const part = (all) => (limit, skip) =>
		Promise.resolve(all().slice(skip ?? 0, (skip ?? 0) + limit));
	const asked = { graph: 0, search: 0 };

	globalThis.demo = { asked, history };
	core.files.list = async (dir) => [
		...(await list(dir)),
		...(dir.endsWith('/api')
			? Array.from({ length: files }, (_, index) => ({
					hidden: false,
					kind: 'file',
					name: `z-${five(index)}.ts`,
					path: `${dir}/z-${five(index)}.ts`,
					size: 1,
				}))
			: []),
	];
	core.files.search = (_root, _query, after) => {
		const from = after ? Number(after.slice(2, 7)) + 1 : 0;

		asked.search += 1;

		return Promise.resolve({
			after: from + 200 < 1000 ? `z-${five(from + 199)}.ts` : null,
			hits: Array.from({ length: 200 }, (_, index) => ({
				line: 1,
				path: `z-${five(from + index)}.ts`,
				text: `const needle = ${from + index};`,
			})),
		});
	};
	core.git.graph = (_dir, limit, skip) => {
		asked.graph += 1;

		return part(() => history)(limit, skip);
	};
	core.git.log = (_dir, limit, skip) =>
		part(() =>
			history.map((commit) => ({
				...commit,
				hash: commit.hash.slice(0, 8),
			})),
		)(limit, skip);
	core.git.status = async (dir) => ({
		...(await status(dir)),
		operation: null,
		files: Array.from({ length: changes }, (_, index) => ({
			conflict: false,
			conflictKind: null,
			originalPath: null,
			path: `src/part-${index % 50}/z-${five(index)}.ts`,
			staged: null,
			unstaged: 'modified',
		})),
	});
	core.git.commitFiles = () =>
		Promise.resolve(
			Array.from({ length: 1200 }, (_, index) => ({
				path: `src/z-${five(index)}.ts`,
				state: 'modified',
			})),
		);
	core.git.branches = () =>
		Promise.resolve(
			Array.from({ length: branches }, (_, index) => ({
				ahead: 0,
				behind: 0,
				current: index === 0,
				date: new Date(
					Date.UTC(2026, 11, 20) - index * 8.64e7,
				).toISOString(),
				gone: false,
				name: index === 0 ? 'main' : `feature/${five(index)}`,
				remote: false,
				subject: `The last of ${five(index)}`,
				upstream: null,
			})),
		);
	core.secrets.list = () =>
		Promise.resolve(
			Array.from({ length: 23 }, (_, index) => ({
				allowedHosts: ['api.example.com'],
				allowRun: false,
				hasValue: true,
				name: `TOKEN_${five(index)}`,
				note: '',
			})),
		);
	core.schedule.runs = () =>
		Promise.resolve(
			Array.from({ length: 200 }, (_, index) => ({
				id: `run-${index}`,
				endedAt: '2026-12-20T10:01:00Z',
				scheduledFor: '2026-12-20T10:00:00Z',
				startedAt: '2026-12-20T10:00:00Z',
				status: 'ok',
				summary: 'Done',
				taskId: 'task',
				taskName: `Run ${five(index)}`,
				times: 1,
				trigger: 'schedule',
			})),
		);
};

try {
	const context = await browser.newContext({
		viewport: { height: 780, width: 1280 },
	});
	const page = await context.newPage();
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	/** The same, in light and in dark. */
	const shotBoth = async (name) => {
		if (!shots) return;

		const theme = (value) =>
			page.evaluate((next) => {
				document.documentElement.dataset.theme = next;
			}, value);

		await shot(`${name}-light`);
		await theme('dark');
		await page.waitForTimeout(150);
		await shot(`${name}-dark`);
		await theme('light');
	};
	const check = async (name, run) => {
		const from = Date.now();

		try {
			const said = await run();

			results.push({ ms: Date.now() - from, name, ok: true, said });
		} catch (error) {
			await shot(`failed-${results.length}`);
			results.push({
				error: String(error).split('\n').slice(0, 3).join(' '),
				name,
				ok: false,
			});
		}
	};
	const rowsIn = (list) => list.locator(':scope > [data-row]').count();
	const fewIn = async (list) => {
		const count = await rowsIn(list);

		expect(count > 10, `only ${count} rows are drawn`);
		expect(count <= MOST_DRAWN, `${count} rows are drawn`);

		return count;
	};
	/** The place of the row that has the keyboard; nothing when it is in none. */
	const focusedRow = () =>
		page.evaluate(() => {
			const row = document.activeElement?.closest('[data-row]');

			return row ? Number(row.dataset.row) : null;
		});
	const rowIs = async (wanted) => {
		await page
			.waitForFunction(
				(place) =>
					document.activeElement?.closest('[data-row]')?.dataset
						.row === String(place),
				wanted,
				{ timeout: 3000 },
			)
			.catch(async () => {
				throw new Error(
					`the keyboard is on the row ${await focusedRow()}, not on ${wanted}`,
				);
			});
	};
	const inSight = (list) =>
		list.evaluate((node) => {
			const row = document.activeElement.closest('[data-row]');
			let scroller = node;

			while (!/auto|scroll/u.test(getComputedStyle(scroller).overflowY))
				scroller = scroller.parentElement;

			const [box, view] = [row, scroller].map((one) =>
				one.getBoundingClientRect(),
			);

			return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
		});

	/**
	 * Scrolls a list as fast as a hand can, and looks at each frame after it is drawn:
	 * at every height in sight there has to be a row, and not the room of one.
	 */
	const scrollFast = async (list, by, times) => {
		const box = await list.evaluate((node) => {
			let scroller = node;

			while (!/auto|scroll/u.test(getComputedStyle(scroller).overflowY))
				scroller = scroller.parentElement;

			const { height, left, top, width } =
				scroller.getBoundingClientRect();

			globalThis.watched = { frames: 0, gaps: [], isOver: false };

			const look = () => {
				const { watched } = globalThis;
				const area = node.getBoundingClientRect();
				// what is over and under the list is not of it
				const from = Math.max(top, area.top) + 4;
				const to = Math.min(top + height, area.bottom) - 24;
				let blank = 0;

				for (let y = from; y < to; y += 20) {
					const at = document.elementFromPoint(left + width / 3, y);

					if (at && node.contains(at) && !at.closest('[data-row]'))
						blank += 1;
				}

				watched.frames += 1;
				if (blank > 0)
					watched.gaps.push([Math.round(scroller.scrollTop), blank]);
				if (!watched.isOver) next();
			};
			// after the frame is laid out: what the person is shown
			const next = () => requestAnimationFrame(() => setTimeout(look, 0));

			next();

			return { x: left + width / 3, y: top + height / 2 };
		});

		await page.mouse.move(box.x, box.y);
		for (let turn = 0; turn < times; turn += 1) {
			await page.mouse.wheel(0, by);
			await page.waitForTimeout(12);
		}
		await page.waitForTimeout(150);

		const { frames, gaps } = await page.evaluate(() => {
			globalThis.watched.isOver = true;

			return globalThis.watched;
		});

		expect(frames > 10, `only ${frames} frames were looked at`);
		expect(
			gaps.length === 0,
			`${gaps.length} of ${frames} frames have a gap: ${JSON.stringify(gaps.slice(0, 3))}`,
		);

		return `${frames} frames`;
	};

	page.setDefaultTimeout(6000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.addInitScript(() =>
		performance.setResourceTimingBufferSize(5000),
	);
	await page.goto(url, { waitUntil: 'load' });
	await page
		.getByRole('heading', { level: 1, name: 'Vektora' })
		.waitFor({ timeout: 30_000 });
	await page.evaluate(fill, {
		branches: BRANCHES,
		changes: CHANGES,
		commits: COMMITS,
		files: FILES,
	});
	await startTerminal(page);
	await showFiles(page);

	const tree = page.getByRole('tree');
	const file = (index) =>
		tree.getByRole('treeitem', {
			exact: true,
			name: `z-${String(index).padStart(5, '0')}.ts`,
		});

	await check('a folder of 10,000 files draws a few of them', async () => {
		await file(0).waitFor();

		const drawn = await fewIn(tree);
		const [whole, row] = await Promise.all([
			tree.evaluate((node) => node.scrollHeight),
			file(0).evaluate((node) => node.getBoundingClientRect().height),
		]);

		// the scroll is the one of all of them
		expect(
			Math.abs(whole - row * (FILES + 5)) < 60,
			`it is ${whole} px tall, for rows of ${row}`,
		);
		expect(
			Number(await file(0).getAttribute('aria-setsize')) === FILES + 5,
			'a row does not say how many there are',
		);
		await shotBoth('1-files');

		return `${drawn} rows`;
	});

	await check('the keyboard goes through them from end to end', async () => {
		await tree.getByRole('treeitem', { name: 'README.md' }).focus();
		await page.keyboard.press('End');
		await rowIs(FILES + 4);
		expect(await inSight(tree), 'the last one is out of sight');
		await shot('2-files-end');
		await page.keyboard.press('ArrowUp');
		await rowIs(FILES + 3);
		await page.keyboard.press('Home');
		await rowIs(0);
		expect(await inSight(tree), 'the first one is out of sight');

		// held down: a row at a time, and none is lost on the way
		for (let turn = 0; turn < 120; turn += 1)
			await page.keyboard.press('ArrowDown');
		await rowIs(120);
		expect(await inSight(tree), 'the row is out of sight');
		await fewIn(tree);
	});

	await check('scrolled fast, no frame has a gap', () =>
		scrollFast(tree, 1800, 40),
	);

	await check('scrolled away, the row keeps the keyboard', async () => {
		expect((await focusedRow()) === 120, 'the focus was lost');
		await fewIn(tree);
		await tree.evaluate((node) => node.scrollTo({ top: 150_000 }));
		await page.waitForTimeout(80);
		await page.keyboard.press('ArrowDown');
		await rowIs(121);
		expect(await inSight(tree), 'it did not come back to it');
	});

	await check('a jump of the scroll bar shows rows at once', async () => {
		const blank = await tree.evaluate(async (node) => {
			const { left, top, height } = node.getBoundingClientRect();
			let count = 0;

			for (const to of [200_000, 3000, 120_000, 0, 260_000]) {
				node.scrollTop = to;
				await new Promise((done) => {
					requestAnimationFrame(() => setTimeout(done, 0));
				});
				for (let y = top + 4; y < top + height - 30; y += 20)
					if (
						!document
							.elementFromPoint(left + 40, y)
							?.closest('[data-row]')
					)
						count += 1;
			}

			return count;
		});

		expect(blank === 0, `${blank} places have no row`);
	});

	await check('a tree is where it was left, and shows its file', async () => {
		await tree.evaluate((node) => node.scrollTo({ top: 90_000 }));
		await page.waitForTimeout(100);

		const at = await tree.evaluate((node) => node.scrollTop);

		// another folder, and back
		await page
			.getByRole('navigation', { name: 'Where these files are' })
			.getByRole('button', { exact: true, name: 'projects' })
			.click();
		await page.getByText('Kept at projects').waitFor();
		await page.getByRole('button', { name: 'Follow the tab' }).click();
		await page.waitForTimeout(200);

		const back = await tree.evaluate((node) => node.scrollTop);

		expect(Math.abs(back - at) < 2, `it is at ${back}, not at ${at}`);
		// a tree is left where it is for a while after its last key, which is this one
		await page.keyboard.press('Control+P');
		await page.waitForTimeout(900);
		await page.getByRole('combobox', { name: 'Search' }).fill('health.ts');
		await page.getByRole('option', { name: /health\.ts/u }).waitFor();
		await page.keyboard.press('Enter');
		await tree
			.getByRole('treeitem', { exact: true, name: 'health.ts' })
			.waitFor();

		await fewIn(tree);
	});

	// the half of the bar has its name too: the panel is inside
	const git = page.getByRole('region', { name: 'Git' }).last();
	const changes = git.getByRole('region', { exact: true, name: 'Changes' });

	await check('3,000 changes, in a list and by folders', async () => {
		await page.keyboard.press('Control+Shift+G');

		const list = changes.getByRole('list');

		await changes
			.getByRole('button', { name: /z-00000\.ts/u })
			.first()
			.waitFor();

		const drawn = await fewIn(list);

		await shotBoth('3-changes');
		await list.locator('[data-row="0"] button').first().focus();
		await page.keyboard.press('End');
		await rowIs(CHANGES - 1);
		expect(await inSight(list), 'the last one is out of sight');
		await page.keyboard.press('PageUp');
		await page.keyboard.press('Home');
		await rowIs(0);

		const frames = await scrollFast(list, 1500, 25);

		await changes
			.getByRole('button', { exact: true, name: 'Show as a tree' })
			.click();
		await page.waitForTimeout(200);
		await fewIn(list);
		await list.evaluate((node) => {
			let scroller = node;

			while (!/auto|scroll/u.test(getComputedStyle(scroller).overflowY))
				scroller = scroller.parentElement;
			scroller.scrollTop = 0;
		});
		await list.locator('[data-row="0"] button').first().focus();
		await page.keyboard.press('End');
		// the folders are rows too: the one with all of them, and its 50
		await rowIs(CHANGES + 50);
		expect(await inSight(list), 'the last one is out of sight');
		await shot('4-changes-folders');

		return `${drawn} rows, ${frames}`;
	});

	await check('the last commits go on as they come near', async () => {
		const last = git.getByRole('region', { name: 'Recent commits' });
		const known = () =>
			last
				.locator('[data-row]')
				.first()
				.evaluate((node) => Number(node.ariaSetSize));

		await last.locator('[data-row]').first().waitFor();
		for (let turn = 0; turn < 40; turn += 1) {
			await git.evaluate((node) => {
				node.scrollTop = node.scrollHeight;
			});
			await page.waitForTimeout(60);
			if ((await known()) >= 200) break;
		}
		expect((await known()) >= 200, `it stops at ${await known()}`);
		expect(
			(await last.locator('[data-row]').count()) <= MOST_DRAWN,
			'too many are drawn',
		);
		await shot('5-recent');
	});

	const branches = page.getByRole('dialog', { name: 'Branches' });

	await check('2,000 branches, with the keyboard', async () => {
		await git.evaluate((node) => {
			node.scrollTop = 0;
		});
		await git.getByRole('button', { name: 'Branch: main' }).click();
		await branches
			.getByRole('button', { exact: true, name: 'feature/00001' })
			.waitFor();

		const drawn = await branches.locator('[data-row]').count();

		expect(drawn <= MOST_DRAWN, `${drawn} rows are drawn`);
		await shotBoth('6-branches');
		await branches.getByRole('textbox').focus();
		// the recent ones, and on to the group after them
		for (let turn = 0; turn < 7; turn += 1)
			await page.keyboard.press('ArrowDown');

		const at = () =>
			page.evaluate(() => document.activeElement.dataset.branch);

		expect(
			(await at()) === 'feature/00006',
			`it is at ${await at()}, in the second group`,
		);
		await page.keyboard.press('End');
		await page.waitForTimeout(100);
		expect(
			(await at()) === 'feature/01999',
			`the last one is ${await at()}`,
		);
		expect(
			await inSight(branches.getByRole('list').last()),
			'the last one is out of sight',
		);
		await shot('7-branches-end');
		await page.keyboard.press('Home');
		await page.waitForTimeout(100);
		expect((await at()) === 'main', `the first one is ${await at()}`);
		await page.keyboard.press('ArrowUp');
		expect(
			await branches
				.getByRole('textbox')
				.evaluate((node) => node === document.activeElement),
			'it does not go back to the search',
		);
		await page.keyboard.press('Escape');
		await branches.waitFor({ state: 'hidden' });

		return `${drawn} rows`;
	});

	const graph = page.getByRole('list', { name: 'Commits' });

	await check('a history of 5,000 commits, to its end', async () => {
		await git.getByRole('button', { name: 'History and branches' }).click();
		await graph.locator('[data-commit]').first().waitFor();

		const drawn = await fewIn(graph);

		await shotBoth('8-history');
		await graph.locator('[data-commit]').first().click();

		const size = () =>
			graph.evaluate(
				(node) =>
					Number(node.querySelector('[data-row]').ariaSetSize) - 1,
			);
		const known = await size();

		expect(known <= 600, `${known} commits were read at once`);

		// End goes to the last one known, and more come as it is near
		for (let turn = 0; turn < 40; turn += 1) {
			const before = await size();

			if (before >= COMMITS) break;

			await page.keyboard.press('End');
			await page
				.waitForFunction(
					(count) =>
						document.querySelector(
							'ol[aria-label="Commits"] [data-row]',
						).ariaSetSize -
							1 >
						count,
					before,
					{ timeout: 3000 },
				)
				.catch(() => {
					throw new Error(`it stops at ${before} commits`);
				});
		}

		await page.keyboard.press('End');
		await rowIs(COMMITS);
		expect(await inSight(graph), 'the last one is out of sight');
		expect(
			(await graph.getByRole('button', { name: 'Load more' }).count()) ===
				0,
			'it offers more past the end',
		);
		await fewIn(graph);
		await shot('9-history-end');

		return `${drawn} rows, ${known} commits at first`;
	});

	await check('the graph is one, whatever its parts', async () => {
		// what each row draws is what the whole history would: the lines go on
		const broken = await graph.evaluate(async (node) => {
			const ends = (row, isTop) =>
				[...row.querySelectorAll('svg path')]
					.flatMap((path) => {
						const numbers = path
							.getAttribute('d')
							.match(/-?[\d.]+/gu)
							.map(Number);
						const isStraight = path.getAttribute('d').includes('V');
						const from = [numbers[0], numbers[1]];
						const to = isStraight
							? [numbers[0], numbers.at(-1)]
							: numbers.slice(-2);

						return [from, to];
					})
					.filter(([, y]) => (isTop ? y === 0 : y >= 28))
					.map(([x]) => x)
					.toSorted((one, other) => one - other)
					.join();
			const bad = [];

			for (const at of [290, 590, 890, 2990, 4790]) {
				node.scrollTop = at * 28;
				await new Promise((done) => {
					requestAnimationFrame(() => setTimeout(done, 0));
				});

				const rows = [...node.querySelectorAll(':scope > [data-row]')];

				for (const [index, row] of rows.entries()) {
					const next = rows[index + 1];

					if (
						next &&
						Number(next.dataset.row) ===
							Number(row.dataset.row) + 1 &&
						row.querySelector('svg') &&
						new Set(ends(row, false).split(',')).size !==
							new Set(ends(next, true).split(',')).size
					)
						bad.push(row.dataset.row);
				}
			}

			return bad;
		});

		expect(
			broken.length === 0,
			`the lines do not meet after ${broken.slice(0, 5).join()}`,
		);
	});

	await check('the history scrolled fast has no gap', () =>
		scrollFast(graph, -2000, 40),
	);

	await check('one that is made meanwhile repeats none', async () => {
		await graph.evaluate((node) => node.scrollTo({ top: 0 }));
		await page.evaluate(() => {
			const { history } = globalThis.demo;

			// a shorter history again, and a commit no one told of
			history.splice(1000);
			history.unshift({
				...history[0],
				hash: 'f'.repeat(40),
				parents: [history[0].hash],
				subject: 'feat: from a terminal',
			});
			history[1] = { ...history[1], refs: [] };
		});
		await page.getByRole('button', { exact: true, name: 'Fetch' }).click();
		// what was read of it is read again, from its start
		await graph.getByText('feat: from a terminal').waitFor();

		const rows = await graph.evaluate(
			(node) => node.querySelector('[data-row]').ariaSetSize,
		);

		expect(Number(rows) === 1002, `${rows} rows are left`);
	});

	await check('a commit with 1,200 files', async () => {
		await graph.locator('[data-commit]').nth(2).click();

		const list = page.getByRole('list', { name: /^Files of/u });

		await list.getByRole('button', { name: /z-00000/u }).waitFor();

		const drawn = await fewIn(list);

		await shot('10-commit');
		await list.locator('[data-row="0"] button').focus();
		await page.keyboard.press('End');
		// and the row of their folder
		await rowIs(1200);
		await page.keyboard.press('Enter');
		await page.getByRole('tab', { name: /Diff/u }).waitFor();

		const review = page
			.locator('[data-has-files] section[aria-label]')
			.getByRole('list');

		await review.locator('[data-row]').first().waitFor();
		await fewIn(review);
		// the file on show is seen in the list of the review
		await review
			.locator('[data-row="1200"] [aria-current="true"]')
			.waitFor();
		await shotBoth('11-review');

		return `${drawn} rows`;
	});

	const options = page.getByRole('listbox').getByRole('option');

	await check('the text of the files goes on past 200 lines', async () => {
		await page.keyboard.press('Control+Shift+K');
		await page.getByRole('combobox', { name: 'Search' }).fill('%needle');
		await options.filter({ hasText: 'needle' }).first().waitFor();

		const first = await options.count();

		for (let turn = 0; turn < 30; turn += 1) {
			if ((await options.count()) >= 1000) break;

			await page
				.getByRole('listbox')
				.evaluate((node) => node.scrollTo({ top: node.scrollHeight }));
			await page.waitForTimeout(60);
		}

		const all = await options.evaluateAll((nodes) =>
			nodes.map((node) => node.textContent),
		);

		expect(first <= 200, `${first} lines at first`);
		expect(all.length === 1000, `${all.length} lines were found`);
		expect(new Set(all).size === 1000, 'a line is there twice');
		expect(
			await page
				.getByRole('combobox', { name: 'Search' })
				.evaluate((node) => node === document.activeElement),
			'the field lost the keyboard',
		);
		await shot('12-search');
		await page.keyboard.press('Escape');

		return `${first} at first, ${await page.evaluate(() => globalThis.demo.asked.search)} parts`;
	});

	await check('200 runs, and that no more are kept', async () => {
		await page.keyboard.press('Control+Shift+K');
		await page
			.getByRole('combobox', { name: 'Search' })
			.fill('>task history');
		await options.first().waitFor();
		await page.keyboard.press('Enter');

		const runs = page.getByRole('list', { name: 'Runs' });

		await runs.getByRole('button').first().waitFor();

		const first = await runs.locator('[aria-current]').count();

		expect(first < 120, `${first} runs are drawn at first`);
		for (let turn = 0; turn < 12; turn += 1) {
			await runs.evaluate((node) =>
				node.scrollTo({ top: node.scrollHeight }),
			);
			await page.waitForTimeout(50);
		}
		await runs.getByText('The last 200 runs are kept.').waitFor();
		expect(
			(await runs.locator('[aria-current]').count()) === 200,
			'not all of them came',
		);
		await shot('13-runs');
		await page.keyboard.press('Escape');

		return `${first} at first`;
	});

	await check('the secrets of the settings go by pages', async () => {
		await page.keyboard.press('Control+,');
		await goToSetting(page, 'variables/secrets');
		await page.getByText('TOKEN_00000').waitFor();
		expect(
			(await page.getByText(/^TOKEN_\d+$/u).count()) === 8,
			'they are not eight to a page',
		);
		await page
			.getByText('Showing 1–8 of 23 items')
			.scrollIntoViewIfNeeded();
		await shotBoth('14-settings');
		await page.getByRole('button', { name: 'Next page' }).click();
		await page.getByText('TOKEN_00008').waitFor();
		await page.getByText('Showing 9–16 of 23 items').waitFor();
	});

	await context.close();
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exitCode = failed.length + problems.length > 0 ? 1 : 0;
