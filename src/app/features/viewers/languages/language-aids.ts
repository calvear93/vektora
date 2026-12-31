import { type Extension } from '@codemirror/state';
import { type LanguageId } from '../language.model.ts';

/** The languages the editor knows more of than its colours: what is wrong, what fits. */
const AIDS: Partial<Record<LanguageId, () => Promise<Extension>>> = {
	dbml: async () => (await import('./dbml.aids.ts')).dbmlAids,
	vdbml: async () => (await import('./dbml.aids.ts')).vdbmlAids,
	mermaid: async () => (await import('./mermaid.aids.ts')).mermaidAids,
};

/**
 * What an editor knows of a language besides its colours, brought the first time a file
 * needs it.
 *
 * @param id - the language
 *
 * @returns the extension; nothing for a language with none
 */
export const loadAids = async (id: LanguageId): Promise<Extension | null> =>
	(await AIDS[id]?.()) ?? null;
