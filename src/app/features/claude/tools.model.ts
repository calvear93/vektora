import { type OwnTool } from '../../ipc/ipc.model.ts';

/** The types a tool may take that are written as a text of several lines: JSON. */
const isJson = (type: string) => type === 'array' || type === 'object';

/**
 * Whether a tool could send files of the harness somewhere: it reads them, and it asks
 * hosts.
 *
 * @param tool - the tool
 *
 * @returns whether it does both
 */
export const canSendFiles = ({ declared: { permissions } }: OwnTool) =>
	permissions.files && permissions.hosts.length > 0;

/**
 * What the person wrote for a tool, as the types it takes.
 *
 * @param tool - the tool
 * @param written - each value as it was written, by its name
 *
 * @returns the input; what was left empty is left out
 * @throws when a value is not of its type: the message is its name
 */
export const inputOf = (
	{ declared }: OwnTool,
	written: Readonly<Record<string, string>>,
): Record<string, unknown> =>
	Object.fromEntries(
		Object.entries(declared.input).flatMap(([name, { type }]) => {
			const text = written[name]?.trim() ?? '';

			if (text === '') return [];
			if (type === 'string') return [[name, written[name]]];
			if (type === 'boolean') return [[name, text === 'true']];

			try {
				const value: unknown = JSON.parse(text);
				const isRight = isJson(type)
					? typeof value === 'object' &&
						value !== null &&
						Array.isArray(value) === (type === 'array')
					: typeof value === 'number' &&
						(type !== 'integer' || Number.isInteger(value));

				if (isRight) return [[name, value]];
			} catch {
				// said below, as any other
			}

			throw new Error(name);
		}),
	);
