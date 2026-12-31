#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the BPMN diagrams: a
 * process is drawn, looked through with the pointer and the keys, searched, and followed to
 * its source. The files are those of the preview (src/app/ipc/order.demo.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/bpmn-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import { startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const diagram = page.getByRole('group', { name: /Preview of order\.bpmn/ });
	const step = (name) => diagram.getByRole('button', { name });
	const detail = page.getByRole('complementary', { name: 'Details' });

	await startTerminal(page);

	await check('a process is drawn with its lanes, steps and flows', async () => {
		await page.keyboard.press('Control+Shift+E');
		await page.getByRole('treeitem', { name: 'docs' }).click();
		await page.getByRole('treeitem', { name: 'order.bpmn' }).dblclick();
		await step(/Review the order/).waitFor();
		expect((await diagram.locator('[data-node]').count()) === 12, 'nodes');
		expect((await diagram.locator('[data-edge]').count()) === 8, 'flows');
		await page.waitForTimeout(300);
		await shot('diagram');
	});

	await check('a step tells what it is, and what comes before and after', async () => {
		await step(/Review the order/).click();
		await detail.getByText('Check the address').waitFor();
		await detail.getByText('User task').waitFor();
		expect(
			(await detail.textContent()).includes('Can it be sent?'),
			await detail.textContent(),
		);
		await shot('detail');
	});

	await check('a step is found by its name', async () => {
		await page.getByLabel('Find a step').fill('courier');
		await page.getByText('1 of 1').waitFor();
		await page.getByLabel('Find a step').fill('');
	});

	await check('a step goes to its line in the source', async () => {
		await step(/Review the order/).click();
		await detail.getByRole('button', { name: 'See it in the source' }).click();
		await page
			.locator('.cm-activeLine', { hasText: 'Review the order' })
			.waitFor();
		await shot('source');
	});

	await check('both at once: what is written is drawn', async () => {
		await page
			.getByRole('radio', { name: 'Split' })
			.check({ force: true });
		await step(/Review the order/).waitFor();
		await page.waitForTimeout(300);
		await shot('split');
	});
});
