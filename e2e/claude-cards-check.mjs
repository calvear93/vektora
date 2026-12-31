#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the cards of what
 * Claude asks: a permission is allowed, refused with a reason or left to the terminal;
 * what is dangerous, long or hides something asks twice; questions and plans are answered
 * whole; a key in the terminal takes the card away; the list of the agents and the card
 * of the tab answer too, and the whole of it works with the keyboard alone. Nothing is
 * ever allowed by a card that just came, was folded or lost its session.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/claude-cards-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { showAgents, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

const open = async (look = {}) => {
	const context = await browser.newContext({
		reducedMotion: look.reducedMotion,
		viewport: { height: look.height ?? 780, width: look.width ?? 1280 },
	});

	await context.addInitScript(
		([theme, density, locale]) => {
			localStorage.setItem('ui.theme', theme);
			localStorage.setItem('ui.density', density);
			localStorage.setItem('ui.locale', locale);
		},
		[
			look.theme ?? 'dark',
			look.density ?? 'default',
			look.locale ?? 'en-US',
		],
	);

	await context.grantPermissions(['clipboard-read', 'clipboard-write']);

	const page = await context.newPage();

	page.setDefaultTimeout(5000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	// several pages load at once: the dev server takes its time with each
	await page.goto(url + (look.query ?? ''), {
		timeout: 30_000,
		waitUntil: 'load',
	});
	await startTerminal(page);
	await page.locator('[data-pane]').first().waitFor();

	return page;
};
const ask = (page, given) =>
	page.evaluate((one) => globalThis.__vektoraClaudeAsks(one), given);
const answers = (page) =>
	page.evaluate(() =>
		globalThis.__vektoraClaudeTold.map(({ answer }) => answer),
	);
const last = async (page) => (await answers(page)).at(-1);
const card = (page) => page.locator('section[data-ask]');
const press = (page, name) =>
	card(page).getByRole('button', { exact: true, name }).click();
/** Has Claude ask, and waits for its card to take presses. */
const asked = async (page, given) => {
	const before = (await answers(page)).length;

	await ask(page, given);
	await card(page).waitFor();
	await page.waitForTimeout(400);

	return before;
};
const settled = async (page) => {
	await card(page).waitFor({ state: 'detached' });
};
const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const bash = (command, more) => ({
	input: { command, description: 'What it is for' },
	...more,
});
const QUESTION = {
	header: 'Store',
	multiSelect: false,
	question: 'How is it stored?',
	options: [
		{ description: 'As it comes', label: 'With dash' },
		{ description: 'It needs a migration', label: 'Only digits' },
	],
};

const checks = {
	'a permission is allowed, now or from now on': async (page) => {
		await asked(page, bash('bun run test'));
		await shot(page, 'permission');
		await press(page, 'Allow');
		await settled(page);
		expect((await last(page)).kind === 'allow', 'it was not allowed');
		await asked(
			page,
			bash('bun run test', {
				suggestions: [
					{ mode: 'bypassPermissions', type: 'setMode' },
					{
						behavior: 'allow',
						destination: 'localSettings',
						rules: [
							{ ruleContent: 'bun run test:*', toolName: 'Bash' },
						],
						type: 'addRules',
					},
				],
			}),
		);
		expect(
			!/bypass/iu.test(await card(page).innerText()),
			'a mode that asks nothing is offered',
		);
		await press(page, 'Always allow Bash(bun run test:*)');
		await settled(page);
		expect(
			(await last(page)).suggestion === 1,
			'it is not the one offered',
		);
	},
	'a card that just came does not take a press meant for something else':
		async (page) => {
			const id = await ask(page, bash('ls'));

			await card(page).waitFor();
			await card(page)
				.getByRole('button', { exact: true, name: 'Allow' })
				.evaluate((button) => button.click());
			expect(
				(await answers(page)).length === 0,
				'it was allowed at once',
			);
			await page.evaluate(
				(gone) => globalThis.__vektoraClaudeGone(gone),
				id,
			);
			await settled(page);
			expect(
				(await answers(page)).length === 0,
				'it was answered when it went',
			);
		},
	'a refusal takes a reason with it': async (page) => {
		await asked(page, bash('bun add left-pad'));
		await press(page, 'Reject');
		await page.keyboard.type('Use what is there');
		await shot(page, 'refusal');
		await page.keyboard.press('Enter');
		await settled(page);

		const said = await last(page);

		expect(
			said.kind === 'deny' && said.message === 'Use what is there',
			JSON.stringify(said),
		);
	},
	'what is dangerous, long or hidden asks twice': async (page) => {
		for (const [command, reason] of [
			['git push --force origin main', /remote repository/u],
			['echo a\n'.repeat(40), /read it to the end/u],
			['ls \u202Egpj.exe', /cannot be seen/u],
		]) {
			const before = await asked(
				page,
				bash(command, {
					suggestions: [
						{
							behavior: 'allow',
							rules: [{ toolName: 'Bash' }],
							type: 'addRules',
						},
					],
				}),
			);

			expect(
				reason.test(await card(page).innerText()),
				`it does not say why: ${await card(page).innerText()}`,
			);
			expect(
				(await card(page)
					.getByRole('button', { name: /^Always/u })
					.count()) === 0,
				'it is offered for ever',
			);
			await press(page, 'Allow');
			await page.waitForTimeout(150);
			expect(
				(await answers(page)).length === before,
				'one press was enough',
			);
			if (command.startsWith('git')) await shot(page, 'danger');
			await page.waitForTimeout(300);
			await press(page, 'Yes, allow it');
			await settled(page);
		}
	},
	'an edit shows what it changes, and hostile text stays text': async (
		page,
	) => {
		await asked(page, {
			tool: 'Edit',
			input: {
				file_path: 'C:\\work\\src\\<img src=x onerror=alert(1)>.ts',
				new_string:
					'const a = 1;\nconst c = 3;\n<script>globalThis.hacked=1</script>',
				old_string: 'const a = 1;\nconst b = 2;',
			},
		});

		const kinds = await card(page)
			.locator('[data-change]')
			.evaluateAll((lines) => lines.map((line) => line.dataset.change));

		expect(
			kinds.join() === 'same,removed,added,added',
			`the change is ${kinds.join()}`,
		);
		expect(
			(await card(page).locator('img, script').count()) === 0 &&
				!(await page.evaluate(() => globalThis.hacked)),
			'its text was read as a page',
		);
		await shot(page, 'edit');
		await press(page, 'Allow');
		await settled(page);
	},
	'questions are answered whole, with options or in words': async (page) => {
		await asked(page, {
			tool: 'AskUserQuestion',
			input: { questions: [QUESTION] },
		});
		expect(
			await card(page)
				.getByRole('button', { name: 'Answer', exact: true })
				.isDisabled(),
			'it can be sent with nothing chosen',
		);
		await card(page).getByText('Only digits').click();
		await shot(page, 'question');
		await press(page, 'Answer');
		await settled(page);
		expect(
			(await last(page)).answers['How is it stored?'] === 'Only digits',
			JSON.stringify(await last(page)),
		);
		await asked(page, {
			tool: 'AskUserQuestion',
			input: {
				questions: [
					QUESTION,
					{ ...QUESTION, multiSelect: true, question: 'Which ones?' },
				],
			},
		});
		// one at a time: the second is not there until the first has its answer
		expect(
			(await card(page).getByRole('group').count()) === 1,
			'both questions are drawn at once',
		);
		expect(
			await card(page)
				.getByRole('button', { name: 'Next', exact: true })
				.isDisabled(),
			'it goes on with nothing answered',
		);
		await card(page)
			.getByRole('textbox', { name: 'Another answer' })
			.click();
		await page.waitForTimeout(100);
		// the field has the keyboard: its numbers are written, and choose nothing
		await page.keyboard.type('As text 1');
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Backspace');
		await press(page, 'Next');
		await card(page)
			.getByRole('group', { name: 'Which ones?' })
			.getByText('With dash')
			.click();
		// what was written of the first one is kept while the other is in sight
		await card(page)
			.getByRole('navigation', { name: 'Questions' })
			.getByRole('button')
			.first()
			.click();
		expect(
			(await card(page).getByRole('textbox').first().inputValue()) ===
				'As text',
			'the first answer was lost',
		);
		await card(page)
			.getByRole('navigation', { name: 'Questions' })
			.getByRole('button')
			.nth(1)
			.click();
		await card(page)
			.getByRole('group', { name: 'Which ones?' })
			.getByText('Only digits')
			.click();
		// writing another answer adds to what is chosen of several, and emptied it goes
		const own = card(page).getByRole('textbox', { name: 'Another answer' });

		await own.fill('Both');
		expect(
			await card(page)
				.getByRole('checkbox', { name: /^With dash/u })
				.isChecked(),
			'writing took an option away',
		);
		await own.fill('');
		await shot(page, 'questions');
		await press(page, 'Next');
		await card(page).getByText('This is what you answer').waitFor();
		await shot(page, 'recap');
		// a second press meant for the last question does not send them
		await press(page, 'Answer');
		expect(await card(page).isVisible(), 'it was sent by a double press');
		await page.waitForTimeout(400);
		await press(page, 'Answer');
		await settled(page);

		const said = (await last(page)).answers;

		expect(
			said['How is it stored?'] === 'As text' &&
				said['Which ones?'] === 'With dash, Only digits',
			JSON.stringify(said),
		);

		// with the keyboard alone: a number chooses, and Enter goes on
		await asked(page, {
			tool: 'AskUserQuestion',
			input: {
				questions: [QUESTION, { ...QUESTION, question: 'And then?' }],
			},
		});
		await card(page).focus();
		await page.keyboard.press('Enter');
		await card(page).getByRole('group', { name: 'How is it' }).waitFor();
		await page.keyboard.press('2');
		expect(
			await card(page)
				.getByRole('radio', { name: /^Only digits/u })
				.isChecked(),
			'its number does not choose it',
		);
		await page.waitForTimeout(150);
		await card(page).getByRole('group', { name: 'How is it' }).waitFor();
		// its words take the place of an option, stay while one takes it back, and are
		// taken up again by their number
		const second = card(page).getByRole('radio', { name: /^Only digits/u });

		await page.keyboard.press('3');
		await page.keyboard.type('Mine');
		expect(!(await second.isChecked()), 'two answers to one question');
		await second.click({ force: true });
		expect((await own.inputValue()) === 'Mine', 'its words were lost');
		await page.keyboard.press('3');
		expect(!(await second.isChecked()), 'its number does not take it up');
		await second.click({ force: true });
		await page.keyboard.press('Enter');
		await card(page).getByRole('group', { name: 'And then?' }).waitFor();
		await page.waitForTimeout(100);
		await page.keyboard.press('3');
		await page.waitForTimeout(100);
		await page.keyboard.type('Row 1');
		await page.keyboard.press('Shift+Enter');
		await page.keyboard.type('Row 2');
		await page.keyboard.press('Enter');
		await card(page).getByText('This is what you answer').waitFor();
		await page.waitForTimeout(400);
		await page.keyboard.press('Enter');
		await settled(page);
		expect(
			(await last(page)).answers['And then?'] === 'Row 1\nRow 2' &&
				(await last(page)).answers['How is it stored?'] ===
					'Only digits',
			JSON.stringify(await last(page)),
		);
	},
	'a plan floats, is approved, or sent back': async (page) => {
		const plan = {
			tool: 'ExitPlanMode',
			input: {
				plan: '# Check the number\n\n1. Move it to `rut.ts`\n2. Use it in the form\n\n<img src=x onerror="globalThis.hacked=1">\n\n```ts\nconst a = 1;\n```',
			},
		};

		// the other ways to approve are behind the arrow of its button
		const approveWith = async (name) => {
			await page.waitForTimeout(400);
			await press(page, 'Other ways to approve');
			await page.getByRole('menuitem', { name }).click();
		};

		await asked(page, plan);
		await card(page)
			.getByRole('heading', { name: 'Check the number' })
			.waitFor();
		await shot(page, 'plan');
		expect(
			!(await page.evaluate(() => globalThis.hacked)),
			'a plan ran something',
		);
		await approveWith('Approve and accept edits');
		await settled(page);
		expect(
			(await last(page)).mode === 'acceptEdits',
			'the mode is another',
		);
		// the automatic mode is asked for here, on the plan, and nowhere else
		await asked(page, plan);
		await approveWith('Approve and auto mode');
		await settled(page);
		expect((await last(page)).mode === 'auto', 'the mode is not auto');
		await asked(page, plan);
		// it floats in the middle of its pane, as the questions, all of it in sight
		const place = await card(page).evaluate((node) => {
			const own = node.getBoundingClientRect();
			const pane = node.parentElement.getBoundingClientRect();

			return {
				bottom: pane.bottom - own.bottom,
				left: own.left - pane.left,
				right: pane.right - own.right,
				top: own.top - pane.top,
			};
		});

		expect(
			place.top > 0 &&
				place.bottom > 0 &&
				place.left > 0 &&
				Math.abs(place.left - place.right) < 2,
			`the plan does not float: ${JSON.stringify(place)}`,
		);
		expect(
			await card(page)
				.getByRole('button', { name: 'Ask for changes' })
				.isDisabled(),
			'changes are asked for without saying which',
		);
		await card(page).getByRole('textbox').fill('Add a test');
		await page.keyboard.press('Enter');
		await settled(page);
		expect(
			(await last(page)).message ===
				'Correct the plan before going on: Add a test',
			'what was asked is lost',
		);
		// put away to see the terminal, and back
		await asked(page, plan);
		await press(page, 'Fold');
		await page.locator('button[data-ask]').click();
		await press(page, 'Reject');
		await settled(page);
		expect((await last(page)).kind === 'deny', 'it was not rejected');
	},
	'the lines of a question stay lines': async (page) => {
		await asked(page, {
			tool: 'AskUserQuestion',
			input: {
				questions: [
					{
						...QUESTION,
						question: [
							'PR #12 — 3 active finding(s): what do I do with each? One line, by id: publish · debt · ignore, and the rest as it is now.',
							'',
							'🚦 Quality Gate: ❌ FAILED · F-001…F-002 block it',
							'🟠 F-001 · Major · non-idempotent — orders.service.ts:165-178',
							'🟠 F-002 · Major · missing-validation — orders.service.ts:136-139',
							'🔵 F-003 · Info · duplicated-logic — rules.docs.ts:31-48',
							'',
							'- `publish` comments it',
							'- `debt` leaves it for later',
							'',
							'📄 Detail: reviews/PR-12/review.html',
						].join('\n'),
					},
				],
			},
		});
		expect(
			(await card(page).getByRole('heading').first().textContent()) ===
				'PR #12 — 3 active finding(s): what do I do with each?',
			'its title is not only the question',
		);

		const detail = card(page).getByRole('region', {
			name: 'What goes with the question',
		});

		await detail.getByRole('listitem').first().waitFor();

		const rows = await detail
			.locator('p', { hasText: /F-00\d · / })
			.evaluateAll((all) =>
				all.map((one) => ({
					left: one.lastElementChild.getBoundingClientRect().left,
					top: one.getBoundingClientRect().top,
					weight: getComputedStyle(one).fontWeight,
				})),
			);

		expect(
			rows.length === 3 &&
				rows.every(({ weight }) => Number(weight) < 500) &&
				rows.every(({ left }) => left === rows[0].left) &&
				rows[0].top < rows[1].top,
			JSON.stringify(rows),
		);
		await shot(page, 'question-lines');
		// a short pane keeps what answers it in sight
		await page.setViewportSize({ height: 460, width: 1280 });
		await page.waitForTimeout(300);
		await shot(page, 'question-lines-short');
		await page.setViewportSize({ height: 780, width: 1280 });
		await page.keyboard.press('Control+Shift+Y');
		await page.waitForTimeout(400);
		await page.keyboard.press('1');
		await page.keyboard.press('Enter');
		await settled(page);
	},
	'answering in the terminal folds the card, to come back to': async (
		page,
	) => {
		const pill = page.locator('button[data-ask]');

		await asked(page, bash('ls'));
		await press(page, 'Answer in the terminal');
		await pill.waitFor();
		expect((await answers(page)).length === 0, 'it was decided');
		await page.waitForTimeout(100);
		expect(
			await page.evaluate(() =>
				document.activeElement?.classList.contains(
					'xterm-helper-textarea',
				),
			),
			'the terminal does not have the keyboard',
		);

		await pill.click();
		await page.waitForTimeout(400);
		await page.keyboard.press('Enter');
		await settled(page);
		expect((await last(page)).kind === 'allow', 'it was not taken up');
		await page
			.locator('.xterm')
			.first()
			.click({ position: { x: 20, y: 20 } });

		const before = await asked(page, bash('ls'));

		// moving among the answers of the terminal is not answering
		await page.keyboard.press('ArrowDown');
		await page.keyboard.type('a');
		await page.waitForTimeout(200);
		expect(
			(await answers(page)).length === before,
			'a letter took it away',
		);
		await page.keyboard.press('1');
		await page.waitForTimeout(200);
		expect(
			(await answers(page)).length === before,
			'a key of the terminal decided',
		);
		expect((await pill.count()) === 0, 'a number folded the card');
		expect(
			await page.evaluate(() =>
				Boolean(document.activeElement?.closest('section[data-ask]')),
			),
			'the keyboard did not go to the card',
		);
		await press(page, 'Allow');
		await settled(page);
		expect((await last(page)).kind === 'allow', 'it was not taken up');
	},
	'a key typed in the terminal answers in the card over it': async (page) => {
		const pill = page.locator('button[data-ask]');
		const toTerminal = () =>
			page.evaluate(() =>
				document.querySelector('.xterm-helper-textarea').focus(),
			);

		await page
			.locator('.xterm')
			.first()
			.click({ position: { x: 20, y: 20 } });

		const before = await asked(page, {
			input: { questions: [QUESTION] },
			tool: 'AskUserQuestion',
		});

		await toTerminal();
		await page.keyboard.press('2');
		expect(
			await card(page).locator('[data-option="2"]').isChecked(),
			'the number did not choose',
		);
		expect((await pill.count()) === 0, 'the card was folded');
		// a letter is lost, and Enter with the keyboard back in the terminal goes on
		await toTerminal();
		await page.keyboard.type('a ');
		expect((await answers(page)).length === before, 'a letter answered');
		await toTerminal();
		await page.waitForTimeout(400);
		await page.keyboard.press('Enter');
		await settled(page);
		expect((await last(page)).kind === 'answers', 'it was not answered');
		// left to the terminal, its keys are of the terminal
		await asked(page, bash('ls'));
		await press(page, 'Answer in the terminal');
		await pill.waitFor();
		await page.keyboard.press('2');
		await page.waitForTimeout(200);
		expect((await pill.count()) === 1, 'the card came back');
		await pill.click();
		await page.waitForTimeout(400);
		await press(page, 'Reject');
		await page.waitForTimeout(100);
		await shot(page, 'refusal');
		await page.keyboard.press('Enter');
		await settled(page);
	},
	'with the keyboard alone: to it, through it, and out of it': async (
		page,
	) => {
		await asked(page, bash('bun run test'));
		expect(
			await page.evaluate(
				() => !document.activeElement?.closest('[data-ask]'),
			),
			'the card took the keyboard',
		);
		await page.keyboard.press('Control+Shift+Y');
		await page.waitForTimeout(200);
		expect(
			await page.evaluate(
				() => document.activeElement?.textContent === 'Allow',
			),
			'the keyboard is not on Allow',
		);
		// Escape folds it, and nothing is answered
		await page.keyboard.press('Escape');
		await page.locator('button[data-ask]').waitFor();
		await shot(page, 'folded');
		expect((await answers(page)).length === 0, 'Escape answered');
		await page.keyboard.press('Control+Shift+Y');
		await card(page).waitFor();
		await page.waitForTimeout(500);
		await page.keyboard.press('Enter');
		await settled(page);
		expect((await last(page)).kind === 'allow', 'Enter did not allow it');
		// one that is dangerous does not wait on the button that allows it
		const before = await asked(page, bash('rm -rf dist'));

		await page.keyboard.press('Control+Shift+Y');
		await page.waitForTimeout(500);
		await page.keyboard.press('Enter');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(200);
		expect(
			(await answers(page)).length === before,
			'two Enters allowed what is dangerous',
		);
	},
	'the list of the agents and the card of the tab answer too': async (
		page,
	) => {
		await showAgents(page);
		await asked(page, bash('bun run test'));
		await ask(page, {
			tool: 'AskUserQuestion',
			input: { questions: [QUESTION] },
		});

		const list = page.getByRole('region', { name: 'Waiting for you' });

		await list.waitFor();
		await shot(page, 'list');
		expect(
			(await list.locator('[data-ask-row]').count()) === 2,
			'one is missing',
		);
		await list.getByRole('button', { exact: true, name: 'Allow' }).click();
		await page.waitForTimeout(150);
		expect((await last(page)).kind === 'allow', 'the list did not answer');
		await page.getByRole('tab').first().hover();

		const info = page.locator('[data-tab-card]');

		await info.waitFor();
		await shot(page, 'tab');
		await info.getByRole('button', { exact: true, name: 'Answer' }).click();
		await page.waitForTimeout(200);
		expect(
			await page.evaluate(() =>
				Boolean(document.activeElement?.closest('section[data-ask]')),
			),
			`it does not lead to the card, but to ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200))}`,
		);
	},
	'in a small pane and with a long command everything can be reached':
		async () => {
			const page = await open({ height: 420, width: 640 });

			await asked(page, bash(`echo ${'word '.repeat(600)}`));

			const box = await card(page).boundingBox();
			const pane = await page
				.locator('[data-pane]')
				.first()
				.boundingBox();
			const button = await card(page)
				.getByRole('button', { exact: true, name: 'Allow' })
				.boundingBox();

			await shot(page, 'small');
			expect(
				box.y >= pane.y - 1 &&
					box.y + box.height <= pane.y + pane.height + 1,
				'the card leaves its pane',
			);
			expect(
				button.y + button.height <= box.y + box.height,
				'the button is out of the card',
			);
			await page.context().close();
		},
	'what a card says is copied from it, and not from its terminal':
		async () => {
			const plan =
				'# Check the number\n\nMove it to `rut.ts`.\n\n- Use it';

			// one after the other: they share the clipboard of the system
			for (const theme of ['dark', 'light']) {
				const page = await open({ theme });
				const copied = () =>
					page.evaluate(() => navigator.clipboard.readText());
				const empty = () =>
					page.evaluate(() => navigator.clipboard.writeText('-'));
				const item = (name) =>
					// its name has its keys after it
					page.getByRole('menuitem', {
						name: new RegExp(`^${name}(\\s*Ctrl.*)?$`, 'u'),
					});
				const same = async (wanted, how) => {
					await page.waitForTimeout(150);

					const text = (await copied())
						.replaceAll('\r\n', '\n')
						.trim();

					expect(text === wanted, `${how}: ${JSON.stringify(text)}`);
					await empty();
				};
				const shut = async () => {
					await page.keyboard.press('Escape');
					await page.getByRole('menu').waitFor({ state: 'detached' });
				};

				await empty();
				await asked(page, { input: { plan }, tool: 'ExitPlanMode' });

				const line = card(page).getByText('Move it to');

				await line.click({ button: 'right' });
				expect(
					(await item('Copy').getAttribute('aria-disabled')) ===
						'true' || (await item('Copy').isDisabled()),
					'nothing is selected, and it can be copied',
				);
				await item('Copy the plan').click();
				await same(plan, 'the plan');

				// selected with the mouse, as a person does
				await line.click({ clickCount: 3 });
				await line.click({ button: 'right' });
				expect(
					(await item('Paste').count()) +
						(await item('Clear').count()) ===
						0,
					'it is the menu of the terminal',
				);
				await page.waitForTimeout(250);
				await shot(page, `copy-menu-${theme}`);
				await item('Copy').click();
				await same('Move it to rut.ts.', 'the menu');
				for (const keys of ['Control+c', 'Control+Shift+c']) {
					await line.click({ clickCount: 3 });
					await page.keyboard.press(keys);
					await same('Move it to rut.ts.', keys);
				}

				await line.click({ button: 'right' });
				await item('Select all').click();
				await page.keyboard.press('Control+c');
				await page.waitForTimeout(150);

				const all = await copied();

				expect(
					/^Check the number[^]*Use it\s*$/u.test(all.trim()),
					`all of it: ${JSON.stringify(all)}`,
				);
				await card(page)
					.getByRole('textbox')
					.click({ button: 'right' });
				await page.waitForTimeout(200);
				expect(
					(await page.getByRole('menu').count()) === 0,
					'a field opens the menu of the terminal',
				);
				await page.keyboard.press('Escape');
				if (await card(page).isVisible()) await press(page, 'Reject');
				else {
					await page.locator('button[data-ask]').click();
					await press(page, 'Reject');
				}
				await settled(page);

				// a permission and a question are the same card
				await asked(page, bash('bun run test'));
				await card(page).getByText('bun run test').first().click({
					clickCount: 3,
				});
				await page.keyboard.press('Control+c');
				await page.waitForTimeout(150);
				expect(
					(await copied()).includes('bun run test'),
					'the command is not copied',
				);
				await press(page, 'Allow');
				await settled(page);
				await asked(page, {
					input: { questions: [QUESTION] },
					tool: 'AskUserQuestion',
				});
				await card(page).getByText('As it comes').click({
					button: 'right',
				});
				await item('Select all').click();
				await page.keyboard.press('Control+c');
				await page.waitForTimeout(150);
				expect(
					(await copied()).includes('It needs a migration'),
					'the question is not copied',
				);
				await page.context().close();
			}
		},
	'it is drawn the same in every look': async () => {
		await Promise.all(
			[
				{ density: 'compact', locale: 'es-CL', theme: 'light' },
				{
					density: 'touch',
					query: '?tabs=top',
					reducedMotion: 'reduce',
					theme: 'light',
				},
				{ density: 'compact', query: '?tabs=side', theme: 'dark' },
			].map(async (look, place) => {
				const page = await open(look);

				await asked(page, bash('git push --force origin main'));

				const overflow = await card(page).evaluate(
					(node) => node.scrollWidth - node.clientWidth,
				);

				expect(overflow <= 1, `it overflows by ${overflow}`);
				await shot(page, `look-${place}`);
				await page.context().close();
			}),
		);
	},
};

// each in a page of its own, a few at a time
const waiting = Object.entries(checks);

await Promise.all(
	Array.from({ length: 4 }, async () => {
		for (let next = waiting.shift(); next; next = waiting.shift()) {
			const [name, run] = next;
			const page = run.length > 0 ? await open() : null;

			try {
				await run(page);
				results.push({ name, ok: true });
			} catch (error) {
				if (page) await shot(page, `failed-${results.length}`);
				results.push({
					error: String(error).split('\n').slice(0, 4).join(' '),
					name,
					ok: false,
				});
			}
			await page?.context().close();
		}
	}),
);
await browser.close();
console.log(JSON.stringify({ problems, results }, null, 2));
process.exit(problems.length > 0 || results.some(({ ok }) => !ok) ? 1 : 0);
