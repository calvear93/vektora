import { createStore } from 'jotai';
import { expect, test } from 'vitest';
import {
	answeredAtom,
	draftPreviewAtom,
	draftsAtom,
	previewDraftAtom,
} from './drafts.store.ts';

test('the last drafts wait to be looked at, and code does not take their place', () => {
	const store = createStore();
	const held = () => store.get(draftsAtom).a;

	store.set(answeredAtom, { id: 'a', text: 'nothing to copy' });
	expect(held()).toBeUndefined();

	for (const text of ['> one\n\nor\n\n> two', '```\nls\n```'])
		store.set(answeredAtom, { id: 'a', text });
	expect(held()?.ready.map(({ title }) => title)).toEqual(['one', 'two']);
	expect(held()).toMatchObject({ isNew: true });
	expect(held()?.all).toHaveLength(3);

	store.set(previewDraftAtom, { draft: held()!.all[1], id: 'a' });
	expect(store.get(draftPreviewAtom)?.at).toBe(1);
	expect(held()).toMatchObject({ isNew: false });

	// a code is looked at alone
	store.set(previewDraftAtom, { draft: held()!.all[2], id: 'a' });
	expect(store.get(draftPreviewAtom)?.drafts).toHaveLength(1);
});
