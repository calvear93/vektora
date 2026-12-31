/** The marks of a pattern that mean something in an expression, save `*`. */
const SPECIAL = /[$()+.?[\\\]^{|}]/gu;

/**
 * Whether a branch is one the person wants to be told about before working on it.
 *
 * @param branch - its name; nothing when on none
 * @param patterns - the names, where `*` stands for anything (`release/*`)
 *
 * @returns whether it is one of them. A remote branch is not: nobody commits on it
 */
export const isSensitive = (
	branch: string | null | undefined,
	patterns: readonly string[],
): boolean =>
	Boolean(branch) &&
	patterns.some((pattern) => {
		const name = pattern.trim();

		return (
			name !== '' &&
			new RegExp(
				`^${name
					.replaceAll(SPECIAL, String.raw`\$&`)
					.replaceAll(/\*+/gu, '.*')}$`,
				'iu',
			).test(branch!)
		);
	});
