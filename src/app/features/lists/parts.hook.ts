import { errorWords } from '../../ipc/error-words.ts';
import { toast } from '#libs/ui-core';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
	firstPart,
	nextPart,
	type Part,
	type ReadPart,
} from './parts.model.ts';

const NONE: never[] = [];

const reason = errorWords;

/** What is asked of a list that comes by parts. */
export interface PartsOptions<Item> {
	/** What it is the list of: that of something else starts from nothing. */
	of: string;
	/** Reads some of it, past the ones skipped. */
	read: ReadPart<Item>;
	/** How many each part has. */
	size: number;
	/** Whether it is read at all: one that is out of sight waits. */
	isOn?: boolean;
	/** Changes when the list may have: what was read of it is read again. */
	turn?: string;
	/** Tells one from the others. */
	idOf: (item: Item) => string;
}

interface Held<Item> extends Part<Item> {
	of: string;
	/** Why it could not be read. */
	error?: string;
}

/**
 * A list that comes by parts: the first at once, and the next each time more is asked
 * for. What was read of it is read again when it may have changed, and it stays on show
 * meanwhile.
 *
 * @param options - how it is read
 *
 * @returns what is known of it, and what asks for more
 */
export const useParts = <Item>({
	idOf,
	isOn = true,
	of,
	read,
	size,
	turn = '',
}: PartsOptions<Item>) => {
	const [held, setHeld] = useState<Held<Item> | null>(null);
	const [isLoading, setLoading] = useState(false);
	// the last thing asked: the answer to one before is of no use
	const asked = useRef(0);
	// how many are wanted: what is read again has the part that was on its way too
	const wanted = useRef({ count: size, of });
	// whether it is being read from its start
	const isStarting = useRef(false);
	const known = held?.of === of ? held : null;

	const start = async () => {
		const mine = ++asked.current;

		if (wanted.current.of !== of) wanted.current = { count: size, of };

		isStarting.current = true;

		try {
			const part = await firstPart(read, wanted.current.count);

			if (mine === asked.current) setHeld({ ...part, of });
		} catch (error) {
			if (mine === asked.current)
				setHeld({
					error: reason(error),
					hasMore: false,
					items: [],
					of,
				});
		} finally {
			if (mine === asked.current) {
				isStarting.current = false;
				setLoading(false);
			}
		}
	};

	const restart = useEffectEvent(() => void start());
	const stop = useEffectEvent(() => {
		asked.current += 1;
		isStarting.current = false;
	});

	useEffect(() => {
		if (!isOn) return;

		restart();

		return () => stop();
	}, [isOn, of, turn]);

	const more = async (count = size) => {
		if (!known?.hasMore || isLoading) return;

		wanted.current = { count: known.items.length + count, of };
		setLoading(true);

		// it is being read again: all of it, and what is asked for now, in one
		if (isStarting.current) return start();

		const mine = ++asked.current;

		try {
			const part = await nextPart(known.items, {
				idOf,
				read,
				size: count,
			});

			if (mine === asked.current) setHeld({ ...part, of });
		} catch (error) {
			// what was read stays: it can be asked for again
			if (mine === asked.current)
				toast(reason(error), { tone: 'danger' });
		} finally {
			if (mine === asked.current) setLoading(false);
		}
	};

	return {
		error: known?.error,
		hasMore: known?.hasMore ?? false,
		isLoading,
		/** Whether anything of it was read yet. */
		isRead: known !== null,
		items: known?.items ?? (NONE as Item[]),
		more: (count?: number) => void more(count),
	};
};
