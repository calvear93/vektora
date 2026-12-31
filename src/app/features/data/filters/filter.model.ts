import {
	type DbConnection,
	type DbEngine,
	type DbNodeKind,
	type DbStep,
	type ObjectFilter,
	type ObjectRule,
} from '../../../ipc/ipc.model.ts';

/** An object, as a filter looks at it. */
export interface DbObject {
	kind: DbNodeKind;
	name: string;
	/** The schema it is in, or the database where there are no schemas. */
	schema: string;
}

/** The kinds a rule may ask for. */
export const RULE_KINDS = [
	'table',
	'view',
	'routine',
	'collection',
] as const satisfies readonly DbNodeKind[];

/** What a filter decides about: the rest goes with what holds it. */
const FILTERED = new Set<DbNodeKind>(RULE_KINDS);

type Test = (text: string) => boolean;

/** What a rule asks, ready to be asked of thousands; nothing when it does not count. */
const tests = new WeakMap<ObjectRule, Test | null>();

const testOf = ({ by, text }: ObjectRule): Test | null => {
	const sought = text.trim().toLowerCase();

	if (!sought) return null;

	switch (by) {
		case 'contains':
			return (one) => one.includes(sought);
		case 'starts':
			return (one) => one.startsWith(sought);
		case 'ends':
			return (one) => one.endsWith(sought);
		case 'oneOf': {
			const all = new Set(sought.split(',').map((one) => one.trim()));

			return (one) => all.has(one);
		}
		case 'wildcard': {
			const pattern = sought
				.replaceAll(/[$()+.[\\\]^{|}]/gu, String.raw`\$&`)
				// several in a row are as one, and are no more work
				.replaceAll(/\*+/gu, '.*')
				.replaceAll('?', '.');
			const whole = new RegExp(`^${pattern}$`, 'u');

			return (one) => whole.test(one);
		}
		case 'regex':
			try {
				const pattern = new RegExp(text.trim(), 'iu');

				return (one) => pattern.test(one);
			} catch {
				return null;
			}
	}
};

const askOf = (rule: ObjectRule) => {
	let test = tests.get(rule);

	if (test === undefined) {
		test = testOf(rule);
		tests.set(rule, test);
	}

	return test;
};

/**
 * Whether a rule says something that cannot be read: it does not count until it can.
 *
 * @param rule - the rule
 *
 * @returns whether it is wrong
 */
export const isWrongRule = (rule: ObjectRule) =>
	rule.text.trim() !== '' && askOf(rule) === null;

const textFor = (of: ObjectRule['of'], { kind, name, schema }: DbObject) =>
	({ all: `${schema}.${name}`, kind, name, schema })[of].toLowerCase();

const isMet = (rule: ObjectRule, object: DbObject) =>
	askOf(rule)!(textFor(rule.of, object));

/** The rules that count. */
const live = (rules: readonly ObjectRule[]) =>
	rules.filter((rule) => rule.isOn && askOf(rule) !== null);

/** Why an object is left out: the rule that takes it out, or that none lets it in. */
export type LeftOut = ObjectRule | 'notIncluded';

/**
 * Why a filter leaves an object out. Of what is included by the same thing (two schemas)
 * one is enough; by two things (a schema and a name), both have to be met. What is
 * excluded goes out always.
 *
 * @param rules - the rules of the filter
 * @param object - the object
 *
 * @returns why; nothing when it stays
 */
export const leftOutBy = (
	rules: readonly ObjectRule[],
	object: DbObject,
): LeftOut | undefined => {
	const counted = live(rules);
	const out = counted.find((rule) => !rule.isIncluded && isMet(rule, object));

	if (out) return out;

	const includes = counted.filter(({ isIncluded }) => isIncluded);
	const isIn = [...new Set(includes.map(({ of }) => of))].every((of) =>
		includes.some((rule) => rule.of === of && isMet(rule, object)),
	);

	return isIn ? undefined : 'notIncluded';
};

/** What each engine has for itself, by the names of its schemas or of its databases. */
const SYSTEM: Partial<Record<DbEngine, RegExp>> = {
	iris: /^(?:%.*|information_schema)$/iu,
	mongodb: /^(?:admin|config|local)$/u,
	// the ones that go by JDBC: Oracle, DB2, Snowflake and the like
	jdbc: /^(?:ctxsys|dbsnmp|information_schema|mdsys|outln|pg_catalog|sys(?:cat|fun|ibm\w*|proc|stat|tem|tools)?|xdb)$/iu,
	mysql: /^(?:information_schema|mysql|performance_schema|sys)$/iu,
	postgres: /^(?:information_schema|pg_.*)$/u,
	sqlserver:
		/^(?:db_\w+|guest|information_schema|master|model|msdb|sys|tempdb)$/iu,
};

/**
 * Whether a schema or a database is of the server and not of the person.
 *
 * @param engine - the engine
 * @param step - the branch
 *
 * @returns whether it is of the system
 */
export const isSystem = (engine: DbEngine, { kind, name }: DbStep) =>
	(kind === 'schema' || kind === 'database') &&
	SYSTEM[engine]?.test(name) === true;

/** What says which branches of a connection are seen. */
export interface Seen {
	connection: Pick<DbConnection, 'database' | 'engine'>;
	hidesSystem: boolean;
	/** The filter for what is in a branch, by the way to that branch. */
	filterAt: (path: readonly DbStep[]) => ObjectFilter | undefined;
}

/**
 * Whether a branch of the tree is seen.
 *
 * @param seen - what says which ones are
 * @param path - the way to the branch
 *
 * @returns whether it is on show
 */
export const isSeen = (
	{ connection, filterAt, hidesSystem }: Seen,
	path: readonly DbStep[],
): boolean => {
	const last = path.at(-1);

	if (!last) return true;

	const { kind, name } = last;

	// the one that was asked for by its name is never hidden
	if (
		hidesSystem &&
		name !== connection.database &&
		isSystem(connection.engine, last)
	)
		return false;

	const holder = path.at(-2);

	if (FILTERED.has(kind)) {
		const rules = filterAt(path.slice(0, -1))?.rules;

		return (
			!rules ||
			leftOutBy(rules, { kind, name, schema: holder?.name ?? '' }) ===
				undefined
		);
	}
	if (kind !== 'schema') return true;

	// a schema goes only by what is said of schemas: what it has is not known yet
	const rules = filterAt(path.slice(0, -1))?.rules.filter(
		({ of }) => of === 'schema',
	);

	return (
		!rules || leftOutBy(rules, { kind, name, schema: name }) === undefined
	);
};

/**
 * A rule that says nothing yet.
 *
 * @param isIncluded - whether it leaves in what is so
 *
 * @returns the rule
 */
export const newRule = (isIncluded: boolean): ObjectRule => ({
	by: isIncluded ? 'contains' : 'starts',
	isIncluded,
	isOn: true,
	of: 'name',
	text: '',
});
