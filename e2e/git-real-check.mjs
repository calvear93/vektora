// @ts-check
/**
 * Checks, in the built app and in a repository of its own, what Git is told: one of the
 * changes of a file is staged and the other is not, with its line ends as they were; a
 * conflict is settled, and the file is not touched until it is applied; and
 * to sync brings what a remote of this computer has and sends what it lacks.
 *
 * The app is started by this script, with settings of its own. Nothing spends
 * tokens: no AI tool is run.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/git-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9345);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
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

/** Runs the app on settings of its own, and what is asked of its page. */
const withApp = async (seed, folder, run) => {
	const configDir = mkdtempSync(join(tmpdir(), 'vektora-git-'));

	writeFileSync(join(configDir, 'config.json'), JSON.stringify(seed));

	const app = spawn(exe, [folder], {
		env: {
			...process.env,
			// the theme of the app is written in the folder of Claude: not in the one of the person
			CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
			VEKTORA_CONFIG_DIR: configDir,
			WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		},
		stdio: 'ignore',
	});
	let browser;

	try {
		for (let tries = 0; !browser; tries += 1)
			try {
				browser = await chromium.connectOverCDP(
					`http://127.0.0.1:${port}`,
				);
			} catch (error) {
				if (tries > 40) throw error;

				await sleep(500);
			}

		const page = browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((candidate) => !candidate.url().startsWith('devtools://'));

		page.setDefaultTimeout(15_000);
		await run(page, () =>
			JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf8')),
		);
	} finally {
		await browser?.close().catch(() => undefined);
		if (process.platform === 'win32')
			try {
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{
						stdio: 'ignore',
					},
				);
			} catch {
				// it had ended already
			}
		else app.kill();
		await sleep(1500);
		// the web view lets go of its files a moment after it ends
		rmSync(configDir, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	}
};

const until = async (isSo, message) => {
	for (let tries = 0; !isSo(); tries += 1) {
		expect(tries < 60, message);
		await sleep(250);
	}
};

const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

const repo = mkdtempSync(join(tmpdir(), 'vektora-git-repo-'));
const remote = `${repo}-remote`;
const other = `${repo}-other`;
const file = join(repo, 'list.txt');
const git = (...args) =>
	execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' });
const lines = (change) =>
	Array.from({ length: 30 }, (_, at) => change[at] ?? `line ${at}`).join(
		'\r\n',
	) + '\r\n';

git('init', '--quiet', '-b', 'main');
for (const [name, value] of [
	['user.name', 'Vektora Check'],
	['user.email', 'check@vektora.invalid'],
	['commit.gpgsign', 'false'],
	['core.autocrlf', 'false'],
])
	git('config', name, value);
writeFileSync(file, lines({}));
git('add', '.');
git('commit', '-qm', 'one');

try {
	writeFileSync(file, lines({ 2: 'first change', 25: 'second change' }));

	await withApp({}, repo, async (page) => {
		const panel = page.getByRole('region', { name: 'Git' });

		await page.locator('.xterm').first().waitFor();
		await page.keyboard.press('Control+Shift+G');

		await check(
			'one change of a file is staged, not the other',
			async () => {
				await panel
					.getByRole('button', { name: /list\.txt/u })
					.first()
					.click();
				await page.locator('[data-diff-viewer]').waitFor();
				await page
					.getByRole('button', { name: 'Stage this change' })
					.first()
					.click();
				await panel.getByRole('region', { name: 'Staged' }).waitFor();

				const staged = git('diff', '--cached');

				expect(staged.includes('+first change\r'), 'it was not staged');
				expect(!staged.includes('second change'), 'both were staged');
				expect(
					git('show', ':list.txt') === lines({ 2: 'first change' }),
					'what is staged is not the text with that change',
				);
				expect(
					readFileSync(file, 'utf8') ===
						lines({ 2: 'first change', 25: 'second change' }),
					'the file was changed',
				);
				await shot(page, 'git-real-01-part');

				return {};
			},
		);

		await check(
			'a conflict is settled, and only then written',
			async () => {
				git('commit', '-qam', 'ours');
				git('switch', '-qc', 'other', 'HEAD~1');
				writeFileSync(file, lines({ 2: 'other change', 10: 'apart' }));
				git('commit', '-qam', 'theirs');
				git('switch', '-q', 'main');
				try {
					git('merge', 'other');
				} catch {
					// it stops at the conflict: that is what is wanted
				}

				const before = readFileSync(file, 'utf8');

				expect(before.includes('<<<<<<<'), 'there is no conflict');
				await panel
					.getByRole('button', { name: 'Settle the conflict' })
					.click();

				const viewer = page.locator('[data-merge-viewer]');

				await viewer.waitFor();
				await page.getByText('1 left', { exact: true }).waitFor();
				await viewer
					.getByRole('button', { exact: true, name: 'other' })
					.first()
					.click();
				await page.getByText('All settled', { exact: true }).waitFor();
				await shot(page, 'git-real-02-merge');
				expect(
					readFileSync(file, 'utf8') === before,
					'it was written before it was applied',
				);
				await page
					.getByRole('button', { exact: true, name: 'Apply' })
					.click();
				await page
					.getByRole('heading', { name: 'Nothing is in conflict' })
					.waitFor();
				expect(
					readFileSync(file, 'utf8') ===
						lines({
							2: 'other change',
							10: 'apart',
							25: 'second change',
						}),
					'the result is not what was chosen',
				);
				expect(
					git('diff', '--name-only', '--diff-filter=U') === '',
					'it is not marked as resolved',
				);
				await panel.getByRole('button', { name: 'Continue' }).click();
				await panel
					.getByText('Merge in progress')
					.waitFor({ state: 'hidden' });
				expect(
					git('log', '-1', '--format=%P').trim().split(' ').length ===
						2,
					'the merge was not ended',
				);

				return {};
			},
		);

		await check(
			'to sync brings what the remote has, and sends what it lacks',
			async () => {
				git('init', '--quiet', '--bare', '-b', 'main', remote);
				git('remote', 'add', 'origin', remote);
				git('push', '--quiet', '--set-upstream', 'origin', 'main');
				// another person sends a commit, and there is one here to send
				git('clone', '--quiet', remote, other);
				writeFileSync(join(other, 'theirs.txt'), 'theirs\n');
				git('-C', other, 'add', '.');
				git(
					...['-C', other, '-c', 'user.name=Other'],
					...['-c', 'user.email=other@vektora.invalid'],
					...['commit', '-qm', 'from the other'],
				);
				git('-C', other, 'push', '--quiet');

				const sync = page.locator('[data-git-sync]');

				await sync.click();
				await page
					.getByRole('alertdialog')
					.getByRole('button', {
						name: 'Sync, and do not ask again',
					})
					.click();
				await until(
					() => existsSync(join(repo, 'theirs.txt')),
					'what the remote had was not brought',
				);

				writeFileSync(join(repo, 'ours.txt'), 'ours\n');
				git('add', 'ours.txt');
				git('commit', '-qm', 'from here');
				await sync.getByText('1').waitFor();
				await shot(page, 'git-real-03-sync');
				await sync.click();
				await until(
					() =>
						git('-C', remote, 'log', '-1', '--format=%s').trim() ===
						'from here',
					'what was here was not sent',
				);

				return {};
			},
		);
	});
} finally {
	for (const folder of [remote, other])
		rmSync(folder, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	rmSync(repo, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, results }, null, 2));
process.exitCode = failed === 0 ? 0 : 1;
