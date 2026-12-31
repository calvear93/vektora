#!/usr/bin/env node
/**
 * Writes the rest of the icons a person can choose: every icon of lucide that the kit does
 * not have, and the ones drawn here (`icon-own.mjs`), with what each is called and looked
 * for by in English and in Spanish (`icon-words.mjs`). The app reads both files once they
 * are asked for.
 *
 *   npm pack lucide-static@0.575.0   # ISC, https://lucide.dev; unpacked anywhere
 *   node scripts/icons.mjs <folder of the package>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICONS } from '../src/libs/ui-core/icon/icon.registry.ts';
import { OWN } from './icon-own.mjs';
import { NOUNS, QUALITIES } from './icon-words.mjs';

const from = process.argv[2];

if (!from) throw new Error('Say where the package of lucide-static is.');

const read = (name) => JSON.parse(readFileSync(join(from, name), 'utf8'));
const nodes = read('icon-nodes.json');
const tags = read('tags.json');
const attributesOf = (attributes) =>
	Object.entries(attributes)
		.filter(([name]) => name !== 'key')
		.map(([name, value]) => [name, String(value)]);
/** What tells a drawing, whatever it is called: lucide and the kit name some apart. */
const keyOf = (shapes) =>
	JSON.stringify(shapes.map(([tag, own]) => [tag, attributesOf(own).sort()]));

const words = new Map();

for (const [category, text] of [
	...Object.entries(NOUNS),
	[undefined, QUALITIES],
])
	for (const entry of text.trim().split(/\s+/u)) {
		const [word, said] = entry.split(':');

		if (!words.has(word))
			words.set(word, {
				category,
				said: said.split('|').map((one) => one.replaceAll('.', ' ')),
			});
	}

const unknown = new Set();
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** What an icon is called, by the words of its name and of what it is tagged with. */
const wordsOf = (name, tagged) => {
	const parts = name.split('-').filter((part) => !/^\d+$/u.test(part));
	const known = parts.map((part) => {
		if (!words.has(part)) unknown.add(part);

		return words.get(part) ?? { said: [part] };
	});
	const more = tagged
		.filter((tag) => /^[a-z]+$/u.test(tag))
		.flatMap((tag) => words.get(tag)?.said ?? []);
	const en = capital(parts.join(' '));
	const es = capital(known.map(({ said }) => said[0]).join(' '));
	const also = new Set([
		...known.flatMap(({ said }) => said.slice(1)),
		...tagged,
		...more,
	]);

	return {
		also: [...also].join(' '),
		category:
			known.find(({ category }) => category && category !== 'shapes')
				?.category ?? 'shapes',
		en,
		es,
	};
};

const kit = new Set(Object.values(ICONS).map((shapes) => keyOf(shapes)));
// read as text: what it imports is of the app, and not for Node
const offered = new Set(
	[
		...readFileSync(
			'src/app/features/look/icon-catalog.ts',
			'utf8',
		).matchAll(/\[\s*'(?<name>[\w-]+)',\s*'/gu),
	].map(({ groups }) => groups.name),
);
const drawings = {};
const catalog = [];
const tell = (name, tagged) => {
	const { also, category, en, es } = wordsOf(name, tagged);

	catalog.push([name, category, en, es, also]);
};

for (const [name, { es, shapes, tags: said }] of Object.entries(OWN)) {
	drawings[name] = shapes;
	catalog.push([
		name,
		'health',
		capital(name.replaceAll('-', ' ')),
		es,
		said,
	]);
}
for (const [name, shapes] of Object.entries(nodes)) {
	// one the kit has under another name is offered by the name of the kit
	if (name in ICONS || name in OWN || kit.has(keyOf(shapes))) continue;

	drawings[name] = shapes.map(([tag, own]) => [
		tag,
		Object.fromEntries(attributesOf(own)),
	]);
	tell(name, tags[name] ?? []);
}
const byKey = new Map(
	Object.entries(nodes).map(([name, shapes]) => [keyOf(shapes), name]),
);

// what the kit has: offered here when its catalogue does not say it, and with more words
// to be found by when it does
for (const [name, shapes] of Object.entries(ICONS)) {
	const real = byKey.get(keyOf(shapes)) ?? name;
	const tagged = [...real.split('-'), ...(tags[real] ?? [])];

	if (offered.has(name))
		catalog.push([name, '', '', '', wordsOf(real, tagged).also]);
	else tell(name, tagged);
}

const lines = (entries) => entries.join(',\n');
const drawn = Object.entries(drawings).map(
	([name, shapes]) => `${JSON.stringify(name)}:${JSON.stringify(shapes)}`,
);

writeFileSync(
	'src/libs/ui-core/icon/more-icons.json',
	`{\n${lines(drawn)}\n}\n`,
);
writeFileSync(
	'src/app/features/look/more-icons.words.json',
	`[\n${lines(catalog.map((icon) => JSON.stringify(icon)))}\n]\n`,
);
console.log(
	`${Object.keys(drawings).length} drawings, ${catalog.length} described`,
);
if (unknown.size > 0) console.log(`not translated: ${[...unknown].join(' ')}`);
