import { toast, useConfirm } from '#libs/ui-core';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type JdbcConfig, type JdbcState } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { dbErrorLine, dbErrorOf } from '../engines.ts';

/**
 * What there is on this machine to go by JDBC, with some settings that may not be applied.
 *
 * @param config - the settings; nothing not to look
 *
 * @returns what there is, and what changes it once something was brought
 */
export const useJdbc = (config: JdbcConfig | undefined) => {
	const [state, setState] = useState<JdbcState>();

	useEffect(() => {
		if (!config) return;

		let isWanted = true;

		ipc()
			.data.jdbc.state(config)
			.then((found) => {
				if (isWanted) setState(found);
			})
			// nothing is told of them: a connection says what it lacks
			.catch(() => undefined);

		return () => {
			isWanted = false;
		};
	}, [config]);

	return [state, setState] as const;
};

/**
 * Asks whether a jar may run, as it is a program that is given a password. It is told
 * once for each: one that changed is asked about again.
 *
 * @returns what asks; gives what there is, or nothing for a no
 */
export const useTrust = () => {
	const { errors, jdbc: texts } = useAppTexts().data;
	const confirm = useConfirm();

	return async (config: JdbcConfig, jar: string) => {
		const isSure = await confirm({
			confirmLabel: texts.trust,
			message: texts.trustMessage(jar),
			title: texts.trustTitle,
		});

		if (!isSure) return undefined;

		try {
			return await ipc().data.jdbc.trust(config, jar);
		} catch (error) {
			toast(dbErrorLine(dbErrorOf(error), errors), { tone: 'danger' });

			return undefined;
		}
	};
};
