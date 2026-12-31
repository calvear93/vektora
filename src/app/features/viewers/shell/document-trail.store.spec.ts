import { createStore } from 'jotai';
import { expect, test } from 'vitest';
import { activePaneAtom } from '../../workspace/workspace.store.ts';
import {
	documentTrailAtom,
	followDocumentAtom,
	placeOf,
	stepDocumentAtom,
} from './document-trail.store.ts';

const setup = () => {
	const store = createStore();

	return {
		shown: () => store.get(activePaneAtom)?.document?.path,
		trail: () => store.get(documentTrailAtom),
		follow: (from: string, to: string) =>
			store.set(followDocumentAtom, { from, to }),
		step: (by: -1 | 1) =>
			store.set(stepDocumentAtom, {
				by,
				from: store.get(activePaneAtom)?.document?.path ?? '',
			}),
	};
};

test('goes back and on along the documents its links led to', () => {
	const { follow, shown, step } = setup();

	follow('/a.md', '/b.md');
	follow('/b.md', '/c.md');
	expect(shown()).toBe('/c.md');
	step(-1);
	step(-1);
	expect(shown()).toBe('/a.md');
	// there is nothing before the first one
	step(-1);
	expect(shown()).toBe('/a.md');
	step(1);
	expect(shown()).toBe('/b.md');
});

test('another link forgets what was ahead', () => {
	const { follow, step, trail } = setup();

	follow('/a.md', '/b.md');
	step(-1);
	follow('/a.md', '/d.md');
	expect(trail()).toStrictEqual({ at: 1, paths: ['/a.md', '/d.md'] });
});

test('a document reached by its tab is found where it was gone through', () => {
	const trail = { at: 2, paths: ['/a.md', '/b.md', '/c.md'] };

	expect(placeOf(trail, '/a.md')).toBe(0);
	expect(placeOf(trail, '/z.md')).toBe(-1);
});
