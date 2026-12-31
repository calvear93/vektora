/**
 * Gives a process what is typed in the order it was typed. Each call to the core goes on
 * its own, and with the computer busy one may arrive before the one made earlier: the
 * next one waits for the one before, and takes all that was typed meanwhile.
 *
 * @param write - gives the process some keys
 *
 * @returns what takes the keys
 */
export const inOrder = (write: (data: string) => Promise<unknown>) => {
	let waiting = '';
	let isWriting = false;

	const flush = async () => {
		isWriting = true;
		while (waiting) {
			const data = waiting;

			waiting = '';
			try {
				await write(data);
			} catch {
				// its process ended: there is nobody to tell
			}
		}
		isWriting = false;
	};

	return (data: string) => {
		waiting += data;
		if (!isWriting) void flush();
	};
};
