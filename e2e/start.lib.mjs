/**
 * A window opens on its home view when it has nothing to open again. The checks that
 * need a terminal start one from there; with tabs already open, nothing is done.
 *
 * @param {import('playwright-core').Page} page - the page of a window of the app
 */
export const startTerminal = async (page) => {
	const home = page.getByRole('heading', { level: 1, name: 'Vektora' });
	const tab = page.getByRole('tab').first();

	await home.or(tab).first().waitFor({ timeout: 30_000 });
	if ((await page.getByRole('tab').count()) > 0) return;

	await page
		.getByRole('button', { name: /^(?:New|Nueva) terminal/u })
		.first()
		.click();
	await tab.waitFor({ timeout: 30_000 });
};

/**
 * Shows the files of the left bar: with the tabs at the side, that bar opens on them.
 *
 * @param {import('playwright-core').Page} page - the page of a window of the app
 */
export const showFiles = async (page) => {
	const tree = page.getByRole('tree');
	// the bar that is on the files, whether or not their tree is drawn yet: it is
	// not until the folder of the terminal is known, and the shortcut would close it;
	// one that is closed keeps its view, out of sight
	const view = page.locator('[data-open] [data-view="files"]');

	if (!(await view.isVisible())) await page.keyboard.press('Control+Shift+E');

	await tree.waitFor();
};

/**
 * Shows the panel of the agents. A window may be about to draw it by itself, and the
 * shortcut would close it then: it is given a moment before it is asked for.
 *
 * @param {import('playwright-core').Page} page - the page of a window of the app
 */
export const showAgents = async (page) => {
	const view = page.locator('[data-open] [data-view="agents"]');

	try {
		await view.waitFor({ timeout: 3000 });
	} catch {
		await page.keyboard.press('Control+Shift+A');
		await view.waitFor();
	}
};

/**
 * Chooses something in the search of the app, by what is written.
 *
 * @param {import('playwright-core').Page} page - the page of a window of the app
 * @param {string} text - what is written
 */
export const quickOpen = async (page, text) => {
	await page.keyboard.press('Control+Shift+K');
	await page.getByRole('combobox', { name: 'Search' }).fill(text);
	await page.locator('[role="option"]').first().waitFor();
	await page.keyboard.press('Enter');
};

/**
 * Starts an agent of the preview, with the harnesses it needs, and waits for it.
 *
 * @param {import('playwright-core').Page} page - the page of a window of the app
 */
export const startAgent = async (page) => {
	await quickOpen(page, 'Settings: Harnesses');

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await settings
		.getByLabel('New folder', { exact: true })
		.fill('~/harnesses');
	await settings.getByRole('button', { exact: true, name: 'Add' }).click();
	await settings
		.getByRole('button', { name: 'Remove ~/harnesses' })
		.waitFor();
	await leaveSettings(page);
	await quickOpen(page, 'Start Incidents');
	await page
		.locator('[data-agent-bar][data-free]')
		.waitFor({ timeout: 9000 });
};

/**
 * Goes to a place of the settings, which are open already.
 *
 * @param {import('playwright-core').Locator | import('playwright-core').Page} root - the
 * window of the settings, or the page it is in
 * @param {string} place - the section and its part, as `git/branches`
 */
export const goToSetting = async (root, place) => {
	const [section, part] = place.split('/');

	await root.locator(`[data-section="${section}"]`).click();
	if (part) await root.locator(`[data-parts] [data-value="${part}"]`).click();
};

/**
 * Applies what was changed in the settings, when they are open and something was.
 *
 * @param {import('playwright-core').Page} page - the page of a window of the app
 */
export const applySettings = async (page) => {
	const apply = page
		.getByRole('dialog', { name: 'Settings' })
		.getByRole('button', { exact: true, name: 'Apply' });

	// the one before may still be saying that it is on its way
	await page.waitForFunction(
		() => !document.querySelector('[data-pending] [aria-busy="true"]'),
	);
	if (!(await apply.isVisible()) || !(await apply.isEnabled())) return;

	await apply.click();
	await page.waitForFunction(
		() => !document.querySelector('[data-pending] [aria-expanded]'),
	);
};

/**
 * Closes the settings, with what was changed in them applied.
 *
 * @param {import('playwright-core').Page} page - the page of a window of the app
 */
export const leaveSettings = async (page) => {
	const settings = page.getByRole('dialog', { name: 'Settings' });

	await applySettings(page);
	await page.keyboard.press('Escape');
	await settings.waitFor({ state: 'hidden' });
};
