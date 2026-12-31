import { type Cookie } from '../../../ipc/ipc.model.ts';

/**
 * A cookie with nothing written yet.
 *
 * @param domain - the host it is for
 *
 * @returns the cookie
 */
export const newCookie = (domain = ''): Cookie => ({
	domain,
	hostOnly: true,
	httpOnly: false,
	name: '',
	path: '/',
	sameSite: '',
	secure: true,
	value: '',
});

/**
 * The cookies of a jar by the host they are of, each host once.
 *
 * @param cookies - the cookies
 *
 * @returns the hosts in order, with their cookies
 */
export const byDomain = (cookies: readonly Cookie[]) =>
	Object.entries(Object.groupBy(cookies, ({ domain }) => domain))
		.map(([domain, own = []]) => ({ cookies: own, domain }))
		.toSorted((a, b) => a.domain.localeCompare(b.domain));

/**
 * The fields of a cookie that have to be written otherwise. The core looks at them again,
 * and knows of the domains nobody has.
 *
 * @param cookie - the cookie
 *
 * @returns the fields
 */
export const cookieProblems = ({ domain, name, path, value }: Cookie) => {
	const isBroken = (text: string) => /[\p{Cc};]/u.test(text);
	const fields: Array<keyof Cookie> = [];

	if (!/^[^\s/:@]+$/u.test(domain.trim())) fields.push('domain');
	if (name.trim() === '' || name.includes('=') || isBroken(name))
		fields.push('name');
	if (!path.startsWith('/') || isBroken(path)) fields.push('path');
	if (isBroken(value)) fields.push('value');

	return fields;
};
