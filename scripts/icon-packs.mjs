/*
 * Makes the packs of file icons the app brings besides its own: which drawing each file
 * and folder has, from the table of each project, and the drawings themselves.
 *
 *     node scripts/icon-packs.mjs
 *
 * One file each in src/app/features/file-icon/packs/, read only when the pack is chosen,
 * and the licences beside them. The versions are fixed here: a new one is taken by
 * changing its number and running this again.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';

const OUT = resolve('src/app/features/file-icon/packs');
const CDN = 'https://cdn.jsdelivr.net';
const MATERIAL = `${CDN}/npm/material-icon-theme@5.41.0`;
const CATPPUCCIN = `${CDN}/gh/catppuccin/vscode-icons@1.26.0`;
const VSCODE = `${CDN}/gh/vscode-icons/vscode-icons@13.0.0`;
const drawings = (name, version) =>
	`${CDN}/npm/@iconify-json/${name}@${version}/icons.json`;

const text = async (url) => {
	const answer = await fetch(url);

	if (!answer.ok) throw new Error(`${url}: ${answer.status}`);

	return answer.text();
};
const json = async (url) => JSON.parse(await text(url));

/**
 * The value of a piece of source that is only data: texts, numbers, lists, objects, and what
 * is `given` by its name. Nothing of what is downloaded is run: anything else is an error.
 */
const read = (node, given) => {
	if (ts.isStringLiteralLike(node)) return node.text;
	if (ts.isNumericLiteral(node)) return Number(node.text);
	if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
	if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
	if (
		ts.isAsExpression(node) ||
		ts.isSatisfiesExpression(node) ||
		ts.isParenthesizedExpression(node)
	)
		return read(node.expression, given);
	if (ts.isArrayLiteralExpression(node))
		return node.elements.map((one) => read(one, given));
	if (ts.isObjectLiteralExpression(node))
		return Object.fromEntries(
			node.properties.map((one) => {
				if (
					!ts.isPropertyAssignment(one) ||
					ts.isComputedPropertyName(one.name)
				)
					throw new Error(`Not data: ${one.getText()}`);

				return [one.name.text, read(one.initializer, given)];
			}),
		);
	if (ts.isIdentifier(node) && Object.hasOwn(given, node.text))
		return given[node.text];
	if (ts.isPropertyAccessExpression(node))
		return read(node.expression, given)?.[node.name.text];

	throw new Error(`Not data: ${node.getText().slice(0, 80)}`);
};

/** What a module of data gives a name to. */
const valueOf = async (url, name, given = {}) => {
	const file = ts.createSourceFile(
		'data.ts',
		await text(url),
		ts.ScriptTarget.Latest,
		true,
	);
	const said = file.statements
		.filter((one) => ts.isVariableStatement(one))
		.flatMap((one) => [...one.declarationList.declarations])
		.find((one) => one.name.getText() === name);

	if (!said?.initializer) throw new Error(`${url}: there is no ${name}`);

	return read(said.initializer, given);
};

const listOf = (value) => (value === undefined ? [] : [value].flat());

const languages = await valueOf(
	`${VSCODE}/src/iconsManifest/languages.ts`,
	'languages',
);
/** What the files of each language of the editor end in: the tables name some by it. */
const byLanguage = new Map(
	Object.values(languages).flatMap((language) =>
		listOf(language.ids).map((id) => [id, language]),
	),
);

/** A pack being made: what each name is drawn as, and what is still to be drawn. */
const packOf = (set, { file, folder, folderOpen }) => {
	const missing = new Set();
	const icons = {};
	/** The drawing by that name, kept; nothing when the set has not got it. */
	const draw = (name) => {
		const id = name.toLowerCase().replaceAll('_', '-');
		const art = set.icons[id] ?? set.icons[set.aliases?.[id]?.parent];

		if (!art) {
			missing.add(id);

			return;
		}

		const { body, left = 0, top = 0 } = art;
		const width = art.width ?? set.width ?? 16;
		const height = art.height ?? set.height ?? 16;

		icons[id] =
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}">${body}</svg>`;

		return id;
	};
	const table = () => ({ extensions: {}, folders: {}, names: {} });
	const pack = { ...table(), light: table() };
	/** The first that is said stays: a language says less than an extension. */
	const say = (part, names, icon) => {
		const id = draw(icon);

		if (id) for (const name of names) part[name.toLowerCase()] ??= id;
	};

	return {
		draw,
		pack,
		say,
		sayLanguage: (part, id, icon) => {
			const language = byLanguage.get(id);

			say(part.extensions, listOf(language?.knownExtensions), icon);
			say(part.names, listOf(language?.knownFilenames), icon);
		},
		/** Writes it, and tells what the set does not draw. */
		write: (name, licence) => {
			const plain = {
				file: draw(file),
				folder: draw(folder),
				folderOpen: draw(folderOpen),
			};

			writeFileSync(
				join(OUT, `${name}.json`),
				`${JSON.stringify({ ...plain, ...pack, icons })}\n`,
			);
			writeFileSync(join(OUT, `${name}.LICENSE`), licence);
			console.log(
				`${name}: ${Object.keys(icons).length} drawings, ${Object.keys(pack.extensions).length} extensions, ${Object.keys(pack.names).length} names, ${Object.keys(pack.folders).length} folders; not drawn: ${[...missing].join(' ') || 'none'}`,
			);
		},
	};
};

mkdirSync(OUT, { recursive: true });

// Material Icon Theme
{
	const [set, theme, licence] = await Promise.all([
		json(drawings('material-icon-theme', '1.2.79')),
		json(`${MATERIAL}/dist/material-icons.json`),
		text(`${MATERIAL}/LICENSE`),
	]);
	const { draw, pack, say, sayLanguage, write } = packOf(set, {
		file: 'document',
		folder: 'folder-base',
		folderOpen: 'folder-base-open',
	});

	for (const [part, from] of [
		[pack.light, theme.light],
		[pack, theme],
	]) {
		for (const [name, icon] of Object.entries(from.fileExtensions))
			say(part.extensions, [name], icon);
		for (const [name, icon] of Object.entries(from.fileNames))
			say(part.names, [name], icon);
		for (const [name, icon] of Object.entries(from.folderNames)) {
			say(part.folders, [name], icon);
			draw(`${icon}-open`);
		}
		for (const [id, icon] of Object.entries(from.languageIds))
			sayLanguage(part, id, icon);
	}
	write('material', licence);
}

// Catppuccin: the light of it is the same drawing in other colours (file-icon.packs.ts)
{
	const [set, files, folders, licence] = await Promise.all([
		json(drawings('catppuccin', '1.2.17')),
		valueOf(`${CATPPUCCIN}/src/defaults/fileIcons.ts`, 'fileIcons'),
		valueOf(`${CATPPUCCIN}/src/defaults/folderIcons.ts`, 'folderIcons'),
		text(`${CATPPUCCIN}/LICENSE`),
	]);
	const { draw, pack, say, sayLanguage, write } = packOf(set, {
		file: 'file',
		folder: 'folder',
		folderOpen: 'folder-open',
	});

	for (const [icon, { fileExtensions, fileNames }] of Object.entries(files)) {
		say(pack.extensions, listOf(fileExtensions), icon);
		say(pack.names, listOf(fileNames), icon);
	}
	for (const [icon, { languageIds }] of Object.entries(files))
		for (const id of listOf(languageIds)) sayLanguage(pack, id, icon);
	for (const [icon, { folderNames }] of Object.entries(folders)) {
		say(pack.folders, listOf(folderNames), `folder-${icon}`);
		draw(`folder-${icon}-open`);
	}
	write('catppuccin', licence);
}

// VSCode Icons
{
	const [set, files, folders, licence] = await Promise.all([
		json(drawings('vscode-icons', '1.2.111')),
		valueOf(
			`${VSCODE}/src/iconsManifest/supportedExtensions.ts`,
			'extensions',
			{ FileFormat: {}, languages },
		),
		valueOf(
			`${VSCODE}/src/iconsManifest/supportedFolders.ts`,
			'extensions',
			{ FileFormat: {} },
		),
		text(`${VSCODE}/LICENSE`),
	]);
	const { draw, pack, say, write } = packOf(set, {
		file: 'default-file',
		folder: 'default-folder',
		folderOpen: 'default-folder-opened',
	});
	const isOn = ({ disabled }) => !disabled;
	/** One that has a drawing for the light is told in both. */
	const sides = ({ icon, light }, kind) => [
		...(light ? [[pack.light, `${kind}-light-${icon}`]] : []),
		[pack, `${kind}-${icon}`],
	];

	for (const one of files.supported.filter(isOn))
		for (const [part, icon] of sides(one, 'file-type')) {
			const globs = listOf(one.filenamesGlob).flatMap((name) =>
				listOf(one.extensionsGlob).map((end) => `${name}.${end}`),
			);

			if (one.filename)
				say(part.names, [...listOf(one.extensions), ...globs], icon);
			else say(part.extensions, listOf(one.extensions), icon);
		}
	// what a language ends in goes after what is said by itself; and the drawing named as
	// the language before the ones that also take it (`yaml` before `esphome`)
	const isNamed = ({ icon, languages: of }) =>
		listOf(of).some(({ ids }) => listOf(ids).includes(icon));

	for (const one of files.supported
		.filter(isOn)
		.toSorted((a, b) => Number(isNamed(b)) - Number(isNamed(a))))
		for (const [part, icon] of sides(one, 'file-type'))
			for (const language of listOf(one.languages)) {
				say(part.extensions, listOf(language.knownExtensions), icon);
				say(part.names, listOf(language.knownFilenames), icon);
			}
	for (const one of folders.supported.filter(isOn))
		for (const [part, icon] of sides(one, 'folder-type')) {
			say(part.folders, listOf(one.extensions), icon);
			draw(`${icon}-opened`);
		}
	write('vscode', licence);
}
