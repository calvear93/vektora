// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the flows: a
 * flow made from the template, steps dragged in parallel and as new stages, a step
 * configured from its menu, and a run with a failure that goes back, a gate the
 * person approves and an agent that says nothing. The core is imitated
 * (src/app/ipc/ipc.browser.ts): its agents give their verdict after a moment.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/flows-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 3).join(' '),
			name,
			ok: false,
		});
	}
};

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const page = await browser.newPage({
		viewport: { height: 860, width: 1440 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const panel = page.getByRole('complementary', { name: 'Right bar' });
	const flow = page.locator('[data-flow]');
	const board = page.getByRole('dialog', { name: 'Flows' });
	const node = (name) => flow.getByRole('article', { exact: true, name });
	const stages = () => flow.locator('[data-stage]');
	/** The names of the steps, stage by stage. */
	const layout = () =>
		page.evaluate(() =>
			[...document.querySelectorAll('[data-flow] [data-stage]')].map(
				(stage) =>
					[...stage.querySelectorAll('[data-flow-step]')]
						.map((step) => step.getAttribute('aria-label'))
						.join('+'),
			),
		);
	const status = (name) => node(name).getAttribute('data-status');
	const waitStatus = (name, wanted) =>
		page.waitForFunction(
			([label, value]) =>
				[...document.querySelectorAll('[data-flow-step]')]
					.find((step) => step.getAttribute('aria-label') === label)
					?.getAttribute('data-status') === value,
			[name, wanted],
		);
	/** Drags with the pointer, as a person does: press, move in steps, let go. */
	const drag = async (source, target) => {
		const from = await source.boundingBox();

		await page.mouse.move(from.x + 24, from.y + 16);
		await page.mouse.down();
		await page.mouse.move(from.x + 40, from.y + 30, { steps: 4 });

		// the places to drop on appear once the drag started
		const to = await target.boundingBox();

		await page.mouse.move(to.x + to.width / 2, to.y + to.height - 20, {
			steps: 12,
		});
		await page.mouse.up();
	};
	const openMenu = async (name) => {
		await node(name)
			.getByRole('button', { name: `Options of ${name}` })
			.click();

		return page.getByRole('menu', { name: `Options of ${name}` });
	};
	const configure = async (name) => {
		const menu = await openMenu(name);

		await menu.getByRole('menuitem', { name: 'Configure…' }).click();

		return page.getByRole('dialog', { name: `Configure ${name}` });
	};

	page.setDefaultTimeout(8000);

	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await panel.waitFor();
	// the harnesses of the preview: the palette of a flow offers them
	await panel.getByRole('button', { name: 'Add a folder' }).click();
	await panel.getByText('Incidents', { exact: true }).waitFor();

	await check(
		'a flow is made from the template and opens in a tab',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'Flows' })
				.click();
			await shot('00-flows-window');
			await board
				.getByRole('button', { name: /^Development with PR/u })
				.click();
			await board.waitFor({ state: 'hidden' });
			await flow.waitFor();
			await node('Developer').waitFor();

			expect(
				JSON.stringify(await layout()) ===
					JSON.stringify([
						'Developer',
						'Tester+Security',
						'Your approval',
						'Open the PR',
						'Reviewer',
					]),
				`the stages are ${JSON.stringify(await layout())}`,
			);
			// two steps at the same time: the stage says how it goes on
			await stages().nth(1).getByText('waits for all').waitFor();
			// each step is tied to those of the next stage
			expect(
				(await flow.locator('[data-flow-edges] path').count()) === 6,
				`${await flow.locator('[data-flow-edges] path').count()} lines between the steps`,
			);
			await shot('01-flow-template');
		},
	);

	await check(
		'a flow with no folder cannot start, and its settings give it one',
		async () => {
			const start = flow.getByRole('button', {
				exact: true,
				name: 'Start',
			});

			expect(await start.isDisabled(), 'it starts with no folder');
			await flow.getByText('Choose the folder it works in').waitFor();
			await flow
				.getByRole('button', { exact: true, name: 'Flow' })
				.click();
			await page
				.getByRole('menuitem', { name: 'Flow settings…' })
				.click();

			const dialog = page.getByRole('dialog', { name: 'Flow settings' });

			await dialog.getByLabel('Folder it works in').fill('C:/repo');
			await dialog
				.getByLabel('Model of its steps')
				.selectOption('sonnet');
			await shot('02-flow-settings');
			await dialog.getByRole('button', { name: 'Save' }).click();
			await dialog.waitFor({ state: 'hidden' });

			const starts = () =>
				page.evaluate(
					() =>
						![
							...document.querySelectorAll('[data-flow] button'),
						].find(
							(button) => button.textContent?.trim() === 'Start',
						)?.disabled,
				);

			// its steps are told the goal: with none written, it does not start either
			expect(!(await starts()), 'it starts with no goal for its steps');
			await flow.getByLabel('Goal').fill('a goal');
			await page.waitForFunction(
				() =>
					![...document.querySelectorAll('[data-flow] button')].find(
						(button) => button.textContent?.trim() === 'Start',
					)?.disabled,
			);
			await flow.getByLabel('Goal').fill('');
		},
	);

	await check(
		'a harness dragged onto a stage runs beside its steps',
		async () => {
			await drag(
				flow.getByRole('button', { exact: true, name: 'Incidents' }),
				stages().nth(1),
			);
			await node('Incidents').waitFor();

			expect(
				(await layout())[1] === 'Tester+Security+Incidents',
				`the stage is ${(await layout())[1]}`,
			);
		},
	);

	await check(
		'a gate dragged between two stages is a step of its own',
		async () => {
			await page.mouse.move(700, 500);

			const chip = flow.getByRole('button', {
				exact: true,
				name: 'Human gate',
			});
			const from = await chip.boundingBox();

			await page.mouse.move(from.x + 20, from.y + 12);
			await page.mouse.down();
			await page.mouse.move(from.x + 40, from.y + 40, { steps: 4 });
			// while something is dragged, the places it can go are on show
			await flow.getByText('In parallel').first().waitFor();
			await shot('03-flow-dragging');

			const slot = await flow
				.locator('[data-flow-drop="before:1"]')
				.boundingBox();

			await page.mouse.move(slot.x + slot.width / 2, slot.y + 60, {
				steps: 12,
			});
			await page.mouse.up();
			await page.waitForFunction(
				() =>
					document.querySelectorAll('[data-flow] [data-stage]')
						.length === 6,
			);

			expect(
				(await layout())[1] === 'Human gate',
				`the stages are ${JSON.stringify(await layout())}`,
			);
		},
	);

	await check(
		'a step moves to another stage, and one is removed from its menu',
		async () => {
			// the gate that was just added goes beside the developer…
			await drag(node('Human gate'), stages().nth(0));
			await page.waitForFunction(
				() =>
					document.querySelectorAll('[data-flow] [data-stage]')
						.length === 5,
			);
			expect(
				(await layout())[0] === 'Developer+Human gate',
				`the stages are ${JSON.stringify(await layout())}`,
			);

			// …and is removed, as is the harness that ran in parallel
			for (const name of ['Human gate', 'Incidents']) {
				const menu = await openMenu(name);

				await menu.getByRole('menuitem', { name: 'Remove' }).click();
				await node(name).waitFor({ state: 'detached' });
			}

			expect(
				JSON.stringify(await layout()) ===
					JSON.stringify([
						'Developer',
						'Tester+Security',
						'Your approval',
						'Open the PR',
						'Reviewer',
					]),
				`the stages are ${JSON.stringify(await layout())}`,
			);
		},
	);

	await check(
		'a step is configured from its menu: model, rules and what will run',
		async () => {
			const dialog = await configure('Tester');

			await dialog
				.getByLabel('What it is asked')
				.fill('Test {goal} demo:fail');
			await dialog
				.getByLabel('Model', { exact: true })
				.selectOption('haiku');
			await dialog.getByLabel('Reasoning').selectOption('low');
			await dialog
				.getByLabel('Tools it uses without asking')
				.fill('Read, Bash(bun test:*)');

			// when it is done and what happens when it fails are said here
			expect(
				(await dialog.getByLabel('If it fails').inputValue()) ===
					'back',
				'the tester does not go back',
			);
			await dialog.getByLabel('Go back to').waitFor();
			await dialog.getByLabel('Most tries').waitFor();
			await dialog.getByLabel('When it is done').selectOption('command');
			await dialog
				.getByLabel('Command that checks it')
				.fill('bun run test');

			const preview = await dialog
				.locator('[data-step-preview]')
				.innerText();

			expect(
				preview.includes('--model haiku') &&
					preview.includes('--effort low') &&
					preview.includes('--allowedTools Read,Bash(bun test:*)'),
				`what will run is: ${preview}`,
			);
			await shot('04-step-dialog');
			await dialog.getByRole('button', { name: 'Save' }).click();
			await dialog.waitFor({ state: 'hidden' });

			// the reviewer of the preview says nothing: the person is asked
			const reviewer = await configure('Reviewer');

			await reviewer
				.getByLabel('What it is asked')
				.fill('Review {goal} demo:silent');
			await reviewer.getByRole('button', { name: 'Save' }).click();
			await reviewer.waitFor({ state: 'hidden' });
		},
	);

	await check(
		'a running flow starts its agents, and cannot be changed',
		async () => {
			await flow.getByLabel('Goal').fill('a login');
			await flow
				.getByRole('button', { exact: true, name: 'Start' })
				.click();
			await waitStatus('Developer', 'running');
			await flow.getByText('Running', { exact: true }).waitFor();

			// the palette is gone, and a step can be looked at but not configured
			expect(
				(await flow
					.getByRole('toolbar', { name: 'Add a step' })
					.count()) === 0,
				'steps can be added while it runs',
			);

			const menu = await openMenu('Security');
			const item = menu.getByRole('menuitem', { name: 'Configure…' });

			expect(
				(await item.getAttribute('aria-disabled')) === 'true' ||
					(await item.isDisabled()),
				'a step can be configured while its flow runs',
			);
			// nothing in it can be chosen now: Escape closes it all the same
			await page.keyboard.press('Escape');
			await menu.waitFor({ state: 'hidden' });

			// the terminal of the step that runs is under the graph
			await flow
				.getByRole('region', { name: 'Terminal of Developer' })
				.locator('.xterm')
				.waitFor();
			// its tab opened behind this one, in a group named after the flow
			expect(
				(
					await page
						.getByRole('tab', { selected: true })
						.first()
						.innerText()
				).includes('Development with PR'),
				'the tab of an agent took the place of the flow',
			);
			await shot('05-flow-running');
		},
	);

	await check(
		'two steps run at the same time, and a failure goes back with why',
		async () => {
			await waitStatus('Developer', 'ok');
			await waitStatus('Security', 'running');
			expect(
				(await status('Tester')) === 'running',
				`the tester is ${await status('Tester')}`,
			);
			// the tester fails the first time: the flow goes back to the developer
			await flow.getByText('Round 2 of').waitFor();
			await waitStatus('Developer', 'running');
			await node('Tester').getByText('1 of 3 tries').waitFor();
			await shot('06-flow-back');
		},
	);

	await check(
		'the gate asks in its node, and the flow waits for the person',
		async () => {
			// the second time around both pass; the tester, once its command does
			await waitStatus('Your approval', 'asking');
			expect(
				(await status('Tester')) === 'ok' &&
					(await status('Security')) === 'ok',
				'the gate asks before both steps are done',
			);

			const alert = node('Your approval').getByRole('alert');

			await alert.getByText('Open the pull request?').waitFor();
			await flow.getByText('They need you').waitFor();
			await page
				.getByRole('button', { exact: true, name: 'Flows: 1' })
				.waitFor();
			await shot('07-flow-gate');
			// not yet: the flow waits, and says so
			await alert.getByRole('button', { name: 'Not yet' }).click();
			await flow.getByText('Waiting for your approval').waitFor();
			await alert.getByRole('button', { name: 'Approve' }).click();
			await waitStatus('Your approval', 'ok');
			await waitStatus('Open the PR', 'running');
		},
	);

	await check(
		'an agent that says nothing has its step ask, and the flow ends',
		async () => {
			await waitStatus('Reviewer', 'running');
			await page.waitForFunction(
				() =>
					[...document.querySelectorAll('[data-flow-step]')]
						.find(
							(step) =>
								step.getAttribute('aria-label') === 'Reviewer',
						)
						?.getAttribute('data-status') === 'asking',
				undefined,
				{ timeout: 12_000 },
			);

			const alert = node('Reviewer').getByRole('alert');

			await alert
				.getByText('It ended its turn without saying how it went.')
				.waitFor();
			await alert
				.getByRole('button', { name: 'Ask it for its verdict' })
				.waitFor();
			await shot('08-flow-silent');
			await alert.getByRole('button', { name: 'Mark as done' }).click();
			await flow.getByText('Done', { exact: true }).first().waitFor();
			await flow
				.getByRole('button', { exact: true, name: 'Start again' })
				.waitFor();
			// it can be changed again
			await flow.getByRole('toolbar', { name: 'Add a step' }).waitFor();
			await shot('09-flow-done');
		},
	);

	await check('a flow that is stopped ends its agents', async () => {
		await flow
			.getByRole('button', { exact: true, name: 'Start again' })
			.click();
		await waitStatus('Developer', 'running');
		await flow.getByRole('button', { exact: true, name: 'Stop' }).click();
		await waitStatus('Developer', 'stopped');
		await flow.getByText('Stopped', { exact: true }).first().waitFor();
	});

	await check('the window says how it went, and starts it', async () => {
		await page.getByRole('button', { exact: true, name: 'Flows' }).click();
		await board
			.locator('[data-flow-entry]')
			.filter({ hasText: 'Development with PR' })
			.click();
		expect(
			(await board.getByLabel('Goal').inputValue()) === 'a login',
			'the last goal is not there',
		);
		await shot('11-window-flow');
		await board.getByRole('button', { exact: true, name: 'Start' }).click();
		await board.waitFor({ state: 'hidden' });
		await waitStatus('Developer', 'running');
		await flow.getByRole('button', { exact: true, name: 'Stop' }).click();
		await waitStatus('Developer', 'stopped');
	});

	await check('the flow reads well in the dark too', async () => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.waitForTimeout(300);
		await shot('10-flow-dark');
		await page.emulateMedia({ colorScheme: 'light' });
	});

	await check('nothing overflows the window', async () => {
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);

		expect(
			overflow <= 0,
			`the page is ${overflow}px wider than the window`,
		);
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
