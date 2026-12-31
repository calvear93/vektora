/** The shortest value a secret may have: a shorter one cannot be hidden in an answer. */
export const MIN_SECRET_VALUE = 8;

/**
 * Whether a text may be the name of a secret: capitals, digits and `_`, a letter first.
 *
 * @param name - the name
 *
 * @returns whether it is one
 */
export const isSecretName = (name: string) =>
	/^[A-Z][0-9A-Z_]{0,63}$/u.test(name);

/**
 * Whether a text may be a host a secret is sent to: a name, or `*.domain`.
 *
 * @param host - the host, as written
 *
 * @returns whether it is one
 */
export const isHostPattern = (host: string) => {
	const name = host.startsWith('*.') ? host.slice(2) : host;
	const labels = name.split('.');
	const isName = labels.every((label) =>
		/^[0-9a-z](?:[-0-9a-z]*[0-9a-z])?$/iu.test(label),
	);

	// under a whole top-level domain is as good as anywhere
	return isName && (!host.startsWith('*.') || labels.length > 1);
};

/**
 * Reads the hosts a person wrote, one per line or with commas between them.
 *
 * @param text - what was written
 *
 * @returns the hosts, in lower case, each once
 */
export const parseHosts = (text: string): string[] => [
	...new Set(
		text
			.split(/[\s,]+/u)
			.map((host) => host.trim().toLowerCase().replace(/\.$/u, ''))
			.filter(Boolean),
	),
];

/** What is wrong with a secret as it was written; nothing when it can be kept. */
export type SecretProblem = 'host' | 'hosts' | 'name' | 'value';

/**
 * Says what keeps a secret from being kept.
 *
 * @param secret - what was written
 * @param secret.name - its name
 * @param secret.hosts - the hosts it may be sent to
 * @param secret.value - its value; empty to keep the one it has
 * @param secret.isNew - whether it is kept for the first time
 *
 * @returns the first problem, or nothing
 */
export const secretProblem = ({
	hosts,
	isNew,
	name,
	value,
}: {
	hosts: string[];
	isNew: boolean;
	name: string;
	value: string;
}): SecretProblem | null => {
	if (!isSecretName(name)) return 'name';
	if (hosts.length === 0) return 'hosts';
	if (!hosts.every(isHostPattern)) return 'host';
	if (
		isNew
			? value.length < MIN_SECRET_VALUE
			: value !== '' && value.length < MIN_SECRET_VALUE
	)
		return 'value';

	return null;
};
