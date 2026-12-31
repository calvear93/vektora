import { useAtomValue } from 'jotai';
import { onDemand } from '../system/on-demand.tsx';
import { useTidyLives } from './live/tidy-lives.hook.ts';
import {
	codeAskAtom,
	commonAskAtom,
	cookiesAskAtom,
	importAskAtom,
} from './asks.store.ts';
import { oauthAskAtom } from './auth/oauth.store.ts';

const CodeDialog = onDemand(
	async () => (await import('./code/CodeDialog.tsx')).CodeDialog,
);
const CommonDialog = onDemand(
	async () => (await import('./common/CommonDialog.tsx')).CommonDialog,
);
const CookiesDialog = onDemand(
	async () => (await import('./cookies/CookiesDialog.tsx')).CookiesDialog,
);
const OauthDialog = onDemand(
	async () => (await import('./auth/OauthDialog.tsx')).OauthDialog,
);
const ImportDialog = onDemand(
	async () => (await import('./import/ImportDialog.tsx')).ImportDialog,
);

/**
 * The dialogs of the client: their code is read when one is asked for.
 *
 * @returns the dialogs
 */
export const ApiDialogs = () => {
	const code = useAtomValue(codeAskAtom);
	const common = useAtomValue(commonAskAtom);
	const cookies = useAtomValue(cookiesAskAtom);
	const incoming = useAtomValue(importAskAtom);
	const token = useAtomValue(oauthAskAtom);

	// here because it is always there: a client may be closed from anywhere
	useTidyLives();

	return (
		<>
			{code && <CodeDialog />}
			{common && <CommonDialog />}
			{cookies && <CookiesDialog />}
			{incoming && <ImportDialog />}
			{token && <OauthDialog />}
		</>
	);
};
