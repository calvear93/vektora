import { type DbEngine } from '../../ipc/ipc.model.ts';
import { ENGINES } from './engines.ts';
import styles from './EngineMark.module.css';

/**
 * What a connection speaks, in two letters and a colour: the logos are not ours to use.
 *
 * @param props - engine mark props
 * @param props.engine - the engine
 * @param props.size - `sm` for a row
 *
 * @returns engine mark
 */
export const EngineMark = ({
	engine,
	size = 'sm',
}: {
	engine: DbEngine;
	size?: 'md' | 'sm';
}) => (
	<span
		aria-hidden
		className={styles.mark}
		data-size={size}
		data-tone={ENGINES[engine].tone}
	>
		{ENGINES[engine].mark}
	</span>
);
