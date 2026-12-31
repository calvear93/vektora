import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { type UserConfigExport } from 'vite';
import { pdfAssets } from './src/app/features/viewers/pdf/pdf-assets.plugin.ts';
import { uiCore } from './src/libs/ui-core/vite/ui-core.plugin.ts';

// the port the Tauri shell opens in development (src-tauri/tauri.conf.json)
const DEV_PORT = 1420;

/** The commit the build is made from; none where there is no Git. */
const commit = () => {
	const git = (...words: string[]) =>
		execFileSync('git', words, {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
		}).trim();

	try {
		const isChanged = git('status', '--porcelain', '--untracked-files=no');

		return `${git('rev-parse', '--short', 'HEAD')}${isChanged && '+'}`;
	} catch {
		return '';
	}
};

export default {
	// what «About» says of the build: see about.model.ts
	define: {
		__BUILD__: JSON.stringify({
			at: new Date().toISOString(),
			commit: commit(),
		}),
	},
	clearScreen: false,
	plugins: [uiCore(), react({ compiler: true }), pdfAssets()],
	build: {
		minify: true,
		sourcemap: false,
		// the web view of the system is always a current one
		target: 'baseline-widely-available',
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [
						{
							name: 'react',
							priority: 100,
							test: /(?:^|\/)(?:react|react-dom)(?:$|\/)/u,
						},
						{
							name: 'terminal',
							priority: 100,
							test: /node_modules\/@xterm/u,
						},
					],
				},
			},
		},
	},
	server: {
		port: DEV_PORT,
		strictPort: true,
		// the Rust side rebuilds on its own: its files are not the dev server's
		watch: { ignored: ['**/src-tauri/**'] },
	},
} satisfies UserConfigExport;
