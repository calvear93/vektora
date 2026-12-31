import { afterEach, describe, expect, test, vi } from 'vitest';
import { backGlass, patchesOf } from './glass-backing.ts';

const root = document.documentElement;
const frame = () =>
	new Promise((done) => {
		requestAnimationFrame(() => done(undefined));
	});
const surface = (box: Partial<DOMRect>) => {
	const node = document.createElement('div');

	node.getBoundingClientRect = () =>
		({ height: 100, left: 10, top: 20, width: 200, ...box }) as DOMRect;
	node.getAnimations = () => [];
	document.body.append(node);

	return node;
};

describe('glass backing', () => {
	afterEach(() => {
		root.style.removeProperty('--ui-glass-backing');
		document.body.replaceChildren();
		vi.restoreAllMocks();
	});

	test('a patch is as large as its surface, where it is, with its corners', () => {
		const { image, position, size } = patchesOf(
			[
				{ height: 100, left: 10, radius: 8, top: 20, width: 200 },
				{ height: 30, left: 5, radius: 40, top: 6, width: 60 },
			],
			'rgb(1, 2, 3)',
		);

		expect(position).toBe('10px 20px, 5px 6px');
		expect(size).toBe('200px 100px, 60px 30px');
		expect(decodeURIComponent(image)).toContain('rx="8" fill="rgb(1, 2, 3)"');
		// a corner is never rounder than half its side
		expect(decodeURIComponent(image)).toContain('rx="15"');
	});

	test('a page that is solid is left as it is', async () => {
		const drop = backGlass(surface({}));

		await frame();
		expect(root.style.backgroundSize).toBe('');
		drop();
	});

	test('the page gets a ground under what floats, and loses it with it', async () => {
		root.style.setProperty('--ui-glass-backing', 'rgb(20, 20, 20)');

		const node = surface({});
		const drop = backGlass(node);

		await frame();
		expect(root.style.backgroundPosition).toBe('11px 21px');
		expect(root.style.backgroundSize).toBe('198px 98px');
		expect(root.style.backgroundRepeat).toBe('no-repeat');

		// on its way out it has none: a rim of it would show
		node.dataset.leaving = '';
		await frame();
		await frame();
		expect(root.style.backgroundSize).toBe('');

		delete node.dataset.leaving;
		await frame();
		await frame();
		expect(root.style.backgroundSize).not.toBe('');

		drop();
		await frame();
		expect(root.style.backgroundSize).toBe('');
	});

	test('one that still moves waits until it rests', async () => {
		root.style.setProperty('--ui-glass-backing', 'rgb(20, 20, 20)');

		const node = surface({});
		let rest: () => void = () => undefined;
		const moving = {
			finished: new Promise<void>((done) => {
				rest = done;
			}),
			playState: 'running',
		};

		node.getAnimations = () => [moving as unknown as Animation];

		const drop = backGlass(node);

		await frame();
		expect(root.style.backgroundSize).toBe('');

		// its end is waited for itself: the page is not always told of it in time
		moving.playState = 'finished';
		rest();
		await frame();
		await frame();
		expect(root.style.backgroundSize).not.toBe('');
		drop();
	});

	test('what neither moves it nor fades it does not take its ground', async () => {
		class Effect {
			constructor(private readonly property: string) {}
			getKeyframes() {
				return [{ [this.property]: '0' }];
			}
		}

		vi.stubGlobal('KeyframeEffect', Effect);
		root.style.setProperty('--ui-glass-backing', 'rgb(20, 20, 20)');

		const node = surface({});
		const running = (property: string) =>
			[
				{
					effect: new Effect(property),
					finished: new Promise(() => undefined),
					playState: 'running',
				},
			] as unknown as Animation[];

		// the bar of its scroll shows under the pointer
		node.getAnimations = () => running('--ui-scroll-shown');

		const drop = backGlass(node);

		await frame();
		expect(root.style.backgroundSize).not.toBe('');

		node.getAnimations = () => running('opacity');
		node.style.top = '1px';
		await frame();
		await frame();
		expect(root.style.backgroundSize).toBe('');
		drop();
		vi.unstubAllGlobals();
	});

	test('a surface that holds the tip of a button is measured itself', async () => {
		root.style.setProperty('--ui-glass-backing', 'rgb(20, 20, 20)');

		const node = surface({});
		const row = document.createElement('div');
		const tip = document.createElement('span');

		// the tip is hidden, further in: it has no size, and is not the glass of this
		tip.dataset.glass = '';
		tip.getBoundingClientRect = () =>
			({ height: 0, left: 0, top: 0, width: 0 }) as DOMRect;
		row.append(tip);
		node.append(row);

		const drop = backGlass(node);

		await frame();
		expect(root.style.backgroundSize).toBe('198px 98px');
		drop();
	});
});
