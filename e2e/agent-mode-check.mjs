#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the mode an agent
 * enters in: chosen from the menu of its harness and from all there is of it, shown in
 * its line, asked for just once, and told when its tool is in another.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/agent-mode-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import { showAgents, startAgent, startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const agents = page.getByRole('complementary', { name: 'Agents' });
	const row = agents
		.getByRole('listitem')
		.filter({
			has: page.getByRole('button', { name: 'Start Incidents' }),
		})
		.first();
	const item = (name) => page.getByRole('menuitem', { exact: true, name });
	const choice = (name) =>
		page.getByRole('menuitemcheckbox', { exact: true, name });

	await startTerminal(page);
	await startAgent(page);
	await showAgents(page);
	await row.waitFor();

	await check(
		'its menu chooses the mode, and its line shows it',
		async () => {
			await row.click({ button: 'right' });
			await item('Enters in mode').hover();
			await choice('Plan').waitFor();
			await shot('01-menu');
			await choice('Plan').click();
			await row.getByTitle('Enters in mode Plan').waitFor();
			await shot('02-row');
		},
	);

	await check('all there is of it has the same choice', async () => {
		await row.getByRole('button', { name: /^Incidents/u }).click();

		const mode = page.getByRole('button', { name: 'Enters in mode: Plan' });

		await mode.click();
		await shot('03-detail');
		await page.getByRole('menuitem', { name: /^As Claude/u }).click();
		await page
			.getByRole('button', { name: 'Enters in mode: As Claude' })
			.waitFor();
		await page.keyboard.press('Escape');
		await row
			.getByTitle('Enters in mode Plan')
			.waitFor({ state: 'detached' });
	});

	await check('one is started in another just once, and told', async () => {
		await row.click({ button: 'right' });
		await item('Start just this once in mode').hover();
		await item('Auto').click();
		// the one of the preview says it is in Plan
		await page
			.getByText(/The agent is in mode Plan: Auto was asked for/u)
			.first()
			.waitFor();
		await shot('04-missed');
		// what the harness has is as it was
		expect(
			(await row.getByTitle(/^Enters in mode/u).count()) === 0,
			'it was kept',
		);
	});
});
