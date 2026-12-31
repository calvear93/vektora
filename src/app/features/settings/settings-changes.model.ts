import { type Config } from '../../ipc/ipc.model.ts';
import { isSame } from '../../store/config-draft.model.ts';

type Tree = Record<string, unknown>;

/** What the settings say in a place (`window.tabs`); nothing when they do not. */
export const valueAt = (config: unknown, key: string): unknown =>
	key
		.split('.')
		.reduce<unknown>(
			(held, name) =>
				typeof held === 'object' && held !== null
					? (held as Tree)[name]
					: undefined,
			config,
		);

/**
 * Whether what the settings say in a place is not what they came with. What is not
 * written is as it came.
 */
export const isChangedAt = (config: Config, defaults: Config, key: string) => {
	const now = valueAt(config, key);

	return now !== undefined && !isSame(now, valueAt(defaults, key));
};

const put = (held: unknown, names: readonly string[], value: unknown): Tree => {
	const [name, ...rest] = names;
	const tree = { ...(held as Tree) };

	tree[name!] = rest.length > 0 ? put(tree[name!], rest, value) : value;

	return tree;
};

/** The settings with some places as they came. */
export const withDefaults = (
	config: Config,
	defaults: Config,
	keys: readonly string[],
): Config =>
	keys.reduce<Config>(
		(held, key) =>
			put(
				held,
				key.split('.'),
				structuredClone(valueAt(defaults, key)),
			) as unknown as Config,
		config,
	);
