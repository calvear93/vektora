import { describe, expect, test } from 'vitest';
import { imageTypeOf, pathForShell } from './paste-image.model.ts';

describe('an image pasted into a terminal', () => {
	test('is taken only when the clipboard holds no text', () => {
		expect(imageTypeOf(['image/png'])).toBe('image/png');
		// an image copied in a browser comes with its markup, not with text
		expect(imageTypeOf(['text/html', 'image/png'])).toBe('image/png');
		expect(imageTypeOf(['image/gif', 'image/jpeg'])).toBe('image/jpeg');
		// cells of a sheet come with a picture of themselves: the text is pasted
		expect(imageTypeOf(['text/plain', 'image/png'])).toBeNull();
		expect(imageTypeOf(['text/plain'])).toBeNull();
		expect(imageTypeOf(['image/svg+xml'])).toBeNull();
		expect(imageTypeOf([])).toBeNull();
	});

	test('is typed as a path the shell takes', () => {
		const path = String.raw`C:\Users\ana\AppData\Local\Temp\vektora\paste\paste-1.png`;

		expect(pathForShell(path, 'pwsh.exe')).toBe(path);
		expect(
			pathForShell(String.raw`C:\Users\Ana Paz\paste-1.png`, 'cmd.exe'),
		).toBe(String.raw`"C:\Users\Ana Paz\paste-1.png"`);
		expect(pathForShell('/tmp/vektora/paste/paste-1.png', 'bash')).toBe(
			'/tmp/vektora/paste/paste-1.png',
		);
	});

	test('is where WSL sees it, in a terminal of WSL', () => {
		const path = String.raw`C:\Users\ana\Temp\paste-1.png`;

		expect(pathForShell(path, 'wsl.exe')).toBe(
			'/mnt/c/Users/ana/Temp/paste-1.png',
		);
		expect(
			pathForShell(path, String.raw`C:\Windows\System32\wsl.exe`),
		).toBe('/mnt/c/Users/ana/Temp/paste-1.png');
		// a shell of Windows that only has «wsl» in its name is not one
		expect(pathForShell(path, 'wslview.exe')).toBe(path);
	});
});
