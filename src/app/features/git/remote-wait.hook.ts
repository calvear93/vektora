import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import { gitRemoteAtom } from './git.store.ts';

/** How long git is waited for before the way to stop it is offered, in milliseconds. */
const SOON = 1500;

/**
 * What takes long is talking to a server: it can be stopped, once it is seen to.
 *
 * @returns whether git has been at it for a while
 */
export const useRemoteWait = () => {
	const isRemote = useAtomValue(gitRemoteAtom);
	const [isLong, setLong] = useState(false);

	useEffect(() => {
		if (!isRemote) return undefined;

		const waited = setTimeout(() => setLong(true), SOON);

		return () => {
			clearTimeout(waited);
			setLong(false);
		};
	}, [isRemote]);

	return isLong;
};
