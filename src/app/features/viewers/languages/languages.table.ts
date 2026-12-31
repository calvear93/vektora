import { type LanguageSupport, type StreamParser } from '@codemirror/language';
import { type Tag } from '@lezer/highlight';

/** A language the viewers know how to colour. */
export interface Language {
	/** The extensions of its files, in lower case and with no dot. */
	extensions: readonly string[];
	id: string;
	/** The language as it is written. */
	name: string;
	/** What else a block of Markdown calls it, in lower case. */
	aliases?: readonly string[];
	/** The files that are of it by their whole name. */
	files?: readonly string[];
	/** Brings its grammar: a chunk of its own, asked for when a file needs it. */
	load: () => Promise<LanguageSupport>;
}

/** A grammar that reads a line at a time, made into one of the editor. */
const legacy = (read: () => Promise<StreamParser<unknown>>) => async () => {
	const [{ LanguageSupport, StreamLanguage }, parser] = await Promise.all([
		import('@codemirror/language'),
		read(),
	]);

	return new LanguageSupport(StreamLanguage.define(parser));
};

/**
 * A grammar with more of its names told apart: what it leaves as a plain name, or as
 * a mark, and is a decorator or the name a method is given.
 */
const marked = async (
	support: LanguageSupport,
	marks: (
		tags: typeof import('@lezer/highlight').tags,
	) => Record<string, Tag>,
) => {
	const [{ LanguageSupport, LRLanguage }, { styleTags, tags }] =
		await Promise.all([
			import('@codemirror/language'),
			import('@lezer/highlight'),
		]);
	const { language } = support;

	return language instanceof LRLanguage
		? new LanguageSupport(
				language.configure({ props: [styleTags(marks(tags))] }),
				support.support,
			)
		: support;
};

/** JavaScript and what is written like it, with its decorators and its methods. */
const script = (options: { jsx?: boolean; typescript?: boolean }) => async () =>
	marked(
		(await import('@codemirror/lang-javascript')).javascript(options),
		(tags) => ({
			'Decorator/@ Decorator/VariableName Decorator/CallExpression/VariableName':
				tags.annotation,
			'Decorator/MemberExpression/PropertyName Decorator/CallExpression/MemberExpression/PropertyName':
				tags.annotation,
			'MethodDeclaration/PropertyDefinition': tags.function(
				tags.definition(tags.propertyName),
			),
		}),
	);

/** C and C++, which one grammar reads, with the methods of their classes. */
const cLike = async () =>
	marked((await import('@codemirror/lang-cpp')).cpp(), (tags) => ({
		'FunctionDeclarator/FieldIdentifier': tags.function(
			tags.definition(tags.propertyName),
		),
		'FunctionDeclarator/ScopedIdentifier/Identifier': tags.function(
			tags.definition(tags.variableName),
		),
	}));

/** Every language, one of each: a new one is a row here. */
export const LANGUAGES: readonly Language[] = [
	{
		extensions: ['apl', 'dyalog'],
		id: 'apl',
		name: 'APL',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/apl')).apl,
		),
	},
	{
		extensions: ['asn', 'asn1'],
		id: 'asn1',
		name: 'ASN.1',
		load: legacy(async () =>
			(await import('@codemirror/legacy-modes/mode/asn1')).asn1({}),
		),
	},
	{
		extensions: ['s', 'asm', 'nasm'],
		id: 'assembly',
		name: 'Assembly',
		aliases: ['asm'],
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/gas')).gas,
		),
	},
	{
		extensions: [],
		id: 'asterisk',
		name: 'Asterisk',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/asterisk'))
					.asterisk,
		),
	},
	{
		extensions: ['bat', 'cmd'],
		id: 'batch',
		name: 'Batch',
		aliases: ['dos'],
		load: legacy(async () => (await import('./small.modes.ts')).batch),
	},
	{
		extensions: ['bf'],
		id: 'brainfuck',
		name: 'Brainfuck',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/brainfuck'))
					.brainfuck,
		),
	},
	{
		extensions: ['c', 'h'],
		id: 'c',
		name: 'C',
		// the grammar of C++ reads C too
		load: cLike,
	},
	{
		extensions: ['clj', 'cljs', 'cljc', 'edn'],
		id: 'clojure',
		name: 'Clojure',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clojure')).clojure,
		),
	},
	{
		extensions: ['cmake'],
		id: 'cmake',
		name: 'CMake',
		files: ['CMakeLists.txt'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/cmake')).cmake,
		),
	},
	{
		extensions: ['cob', 'cbl', 'cpy', 'cobol'],
		id: 'cobol',
		name: 'COBOL',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/cobol')).cobol,
		),
	},
	{
		extensions: ['coffee', 'cson'],
		id: 'coffeescript',
		name: 'CoffeeScript',
		aliases: ['coffee-script'],
		files: ['Cakefile'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/coffeescript'))
					.coffeeScript,
		),
	},
	{
		extensions: ['lisp', 'lsp', 'cl', 'el'],
		id: 'commonlisp',
		name: 'Common Lisp',
		aliases: ['emacs-lisp', 'elisp'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/commonlisp'))
					.commonLisp,
		),
	},
	{
		extensions: [
			'cpp',
			'cc',
			'cxx',
			'c++',
			'hpp',
			'hh',
			'hxx',
			'h++',
			'ino',
			'ipp',
			'tpp',
		],
		id: 'cpp',
		name: 'C++',
		load: cLike,
	},
	{
		extensions: ['cr'],
		id: 'crystal',
		name: 'Crystal',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/crystal')).crystal,
		),
	},
	{
		extensions: ['cs', 'csx', 'cake'],
		id: 'csharp',
		name: 'C#',
		aliases: ['c#'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clike')).csharp,
		),
	},
	{
		extensions: ['css'],
		id: 'css',
		name: 'CSS',
		load: async () => (await import('@codemirror/lang-css')).css(),
	},
	{
		extensions: ['cypher', 'cyp', 'cql'],
		id: 'cypher',
		name: 'Cypher',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/cypher')).cypher,
		),
	},
	{
		extensions: ['d', 'di'],
		id: 'd',
		name: 'D',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/d')).d,
		),
	},
	{
		extensions: ['dart'],
		id: 'dart',
		name: 'Dart',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clike')).dart,
		),
	},
	{
		extensions: ['dbml'],
		id: 'dbml',
		name: 'DBML',
		load: legacy(async () => (await import('./dbml.mode.ts')).dbml),
	},
	{
		extensions: ['vdbml'],
		id: 'vdbml',
		name: 'Vektora DBML',
		load: legacy(async () => (await import('./dbml.mode.ts')).vdbml),
	},
	{
		extensions: ['diff', 'patch'],
		id: 'diff',
		name: 'Diff',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/diff')).diff,
		),
	},
	{
		extensions: ['dockerfile', 'containerfile'],
		id: 'dockerfile',
		name: 'Dockerfile',
		aliases: ['docker'],
		files: ['Dockerfile', 'Containerfile'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/dockerfile'))
					.dockerFile,
		),
	},
	{
		extensions: ['dtd'],
		id: 'dtd',
		name: 'DTD',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/dtd')).dtd,
		),
	},
	{
		extensions: ['dylan', 'dyl'],
		id: 'dylan',
		name: 'Dylan',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/dylan')).dylan,
		),
	},
	{
		extensions: ['ebnf'],
		id: 'ebnf',
		name: 'EBNF',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/ebnf')).ebnf,
		),
	},
	{
		extensions: ['ecl'],
		id: 'ecl',
		name: 'ECL',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/ecl')).ecl,
		),
	},
	{
		extensions: ['e'],
		id: 'eiffel',
		name: 'Eiffel',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/eiffel')).eiffel,
		),
	},
	{
		extensions: ['elm'],
		id: 'elm',
		name: 'Elm',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/elm')).elm,
		),
	},
	{
		extensions: ['erl', 'hrl'],
		id: 'erlang',
		name: 'Erlang',
		files: ['rebar.config'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/erlang')).erlang,
		),
	},
	{
		extensions: ['factor'],
		id: 'factor',
		name: 'Factor',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/factor')).factor,
		),
	},
	{
		extensions: ['fth', '4th', 'forth'],
		id: 'forth',
		name: 'Forth',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/forth')).forth,
		),
	},
	{
		extensions: ['f', 'for', 'f77', 'f90', 'f95', 'f03', 'f08'],
		id: 'fortran',
		name: 'Fortran',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/fortran')).fortran,
		),
	},
	{
		extensions: ['fs', 'fsi', 'fsx'],
		id: 'fsharp',
		name: 'F#',
		aliases: ['f#'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/mllike')).fSharp,
		),
	},
	{
		extensions: ['feature'],
		id: 'gherkin',
		name: 'Gherkin',
		aliases: ['cucumber'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/gherkin')).gherkin,
		),
	},
	{
		extensions: ['glsl', 'vert', 'frag', 'geom', 'comp', 'shader', 'hlsl'],
		id: 'glsl',
		name: 'GLSL',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clike')).shader,
		),
	},
	{
		extensions: ['go'],
		id: 'go',
		name: 'Go',
		aliases: ['golang'],
		load: async () =>
			marked((await import('@codemirror/lang-go')).go(), (tags) => ({
				'CallExpr/SelectorExpr/FieldName': tags.function(
					tags.propertyName,
				),
				'MethodDecl/FieldName': tags.function(
					tags.definition(tags.propertyName),
				),
			})),
	},
	{
		extensions: ['graphql', 'gql', 'graphqls'],
		id: 'graphql',
		name: 'GraphQL',
		load: legacy(async () => (await import('./small.modes.ts')).graphql),
	},
	{
		extensions: ['groovy', 'gvy', 'gradle', 'jenkinsfile'],
		id: 'groovy',
		name: 'Groovy',
		files: ['Jenkinsfile'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/groovy')).groovy,
		),
	},
	{
		extensions: ['hs', 'lhs'],
		id: 'haskell',
		name: 'Haskell',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/haskell')).haskell,
		),
	},
	{
		extensions: ['hx'],
		id: 'haxe',
		name: 'Haxe',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/haxe')).haxe,
		),
	},
	{
		extensions: ['hcl', 'tf', 'tfvars', 'nomad'],
		id: 'hcl',
		name: 'HCL',
		aliases: ['terraform'],
		load: legacy(async () => (await import('./small.modes.ts')).hcl),
	},
	{
		extensions: ['html', 'htm', 'xhtml', 'svelte'],
		id: 'html',
		name: 'HTML',
		load: async () => (await import('@codemirror/lang-html')).html(),
	},
	{
		extensions: ['log'],
		id: 'log',
		name: 'Log',
		aliases: ['logs'],
		files: ['syslog'],
		load: legacy(async () => (await import('./log.mode.ts')).log),
	},
	{
		extensions: ['pro'],
		id: 'idl',
		name: 'IDL',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/idl')).idl,
		),
	},
	{
		extensions: [
			'ini',
			'properties',
			'env',
			'cfg',
			'conf',
			'cnf',
			'prefs',
			'reg',
			'desktop',
			'service',
			'socket',
			'timer',
			'inf',
		],
		id: 'ini',
		name: 'INI',
		aliases: ['dotenv'],
		files: [
			'.editorconfig',
			'.gitconfig',
			'.npmrc',
			'.yarnrc',
			'.gitattributes',
			'.gitignore',
			'.gitmodules',
			'.dockerignore',
			'.npmignore',
			'.prettierignore',
			'.eslintignore',
			'.ignore',
			'.env',
		],
		load: legacy(async () => (await import('./ini.mode.ts')).ini),
	},
	{
		extensions: ['java', 'jav'],
		id: 'java',
		name: 'Java',
		load: async () =>
			marked((await import('@codemirror/lang-java')).java(), (tags) => ({
				'ClassDeclaration/Definition InterfaceDeclaration/Definition EnumDeclaration/Definition':
					tags.definition(tags.className),
				// with its `@`, which is no piece of its own for the grammar
				'MarkerAnnotation!': tags.annotation,
				'MethodDeclaration/Definition ConstructorDeclaration/Definition':
					tags.function(tags.definition(tags.variableName)),
			})),
	},
	{
		extensions: ['js', 'cjs', 'mjs', 'es6'],
		id: 'javascript',
		name: 'JavaScript',
		aliases: ['node'],
		files: ['Jakefile'],
		load: script({}),
	},
	{
		extensions: ['j2', 'jinja', 'jinja2'],
		id: 'jinja',
		name: 'Jinja',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/jinja2')).jinja2,
		),
	},
	{
		extensions: [
			'json',
			'jsonc',
			'json5',
			'webmanifest',
			'geojson',
			'har',
			'ipynb',
		],
		id: 'json',
		name: 'JSON',
		files: [
			'.babelrc',
			'.prettierrc',
			'.eslintrc',
			'.swcrc',
			'bun.lock',
			'composer.lock',
		],
		load: async () => (await import('@codemirror/lang-json')).json(),
	},
	{
		extensions: ['jsx'],
		id: 'jsx',
		name: 'JSX',
		load: script({ jsx: true }),
	},
	{
		extensions: ['jl'],
		id: 'julia',
		name: 'Julia',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/julia')).julia,
		),
	},
	{
		extensions: ['less'],
		id: 'less',
		name: 'Less',
		load: async () => (await import('@codemirror/lang-less')).less(),
	},
	{
		extensions: ['kt', 'kts'],
		id: 'kotlin',
		name: 'Kotlin',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clike')).kotlin,
		),
	},
	{
		extensions: ['ls'],
		id: 'livescript',
		name: 'LiveScript',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/livescript'))
					.liveScript,
		),
	},
	{
		extensions: ['lua'],
		id: 'lua',
		name: 'Lua',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/lua')).lua,
		),
	},
	{
		extensions: ['mk', 'mak', 'make'],
		id: 'makefile',
		name: 'Makefile',
		files: ['Makefile', 'GNUmakefile', 'BSDmakefile', 'Justfile'],
		load: legacy(async () => (await import('./small.modes.ts')).makefile),
	},
	{
		extensions: ['md', 'markdown', 'mdx'],
		id: 'markdown',
		name: 'Markdown',
		load: async () => {
			const [{ LanguageDescription }, { markdown, markdownLanguage }] =
				await Promise.all([
					import('@codemirror/language'),
					import('@codemirror/lang-markdown'),
				]);

			return markdown({
				// the one of GitHub: tables, tasks and what is struck out
				base: markdownLanguage,
				codeLanguages: (name) => {
					// the table is whole by the time a block is read
					// eslint-disable-next-line @typescript-eslint/no-use-before-define -- as above
					const inside = byName(name);

					return inside && inside.id !== 'markdown'
						? LanguageDescription.of({
								load: inside.load,
								name: inside.name,
							})
						: null;
				},
			});
		},
	},
	{
		extensions: ['nb', 'wl', 'wls'],
		id: 'mathematica',
		name: 'Mathematica',
		aliases: ['wolfram'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/mathematica'))
					.mathematica,
		),
	},
	{
		extensions: ['mmd', 'mermaid'],
		id: 'mermaid',
		name: 'Mermaid',
		load: legacy(async () => (await import('./mermaid.mode.ts')).mermaid),
	},
	{
		extensions: ['mo'],
		id: 'modelica',
		name: 'Modelica',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/modelica'))
					.modelica,
		),
	},
	{
		extensions: ['mps', 'mumps', 'ro'],
		id: 'mumps',
		name: 'MUMPS',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/mumps')).mumps,
		),
	},
	{
		extensions: ['nginx', 'nginxconf'],
		id: 'nginx',
		name: 'nginx',
		files: ['nginx.conf'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/nginx')).nginx,
		),
	},
	{
		extensions: ['nsi', 'nsh'],
		id: 'nsis',
		name: 'NSIS',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/nsis')).nsis,
		),
	},
	{
		extensions: ['nt', 'nq'],
		id: 'ntriples',
		name: 'N-Triples',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/ntriples'))
					.ntriples,
		),
	},
	{
		extensions: ['m'],
		id: 'objectivec',
		name: 'Objective-C',
		aliases: ['objective-c', 'objc'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clike'))
					.objectiveC,
		),
	},
	{
		extensions: ['mm'],
		id: 'objectivecpp',
		name: 'Objective-C++',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clike'))
					.objectiveCpp,
		),
	},
	{
		extensions: ['cls', 'mac', 'int', 'rtn', 'inc'],
		id: 'objectscript',
		name: 'ObjectScript',
		aliases: ['cos', 'objectscript-class', 'iris'],
		load: legacy(
			async () => (await import('./objectscript.mode.ts')).objectscript,
		),
	},
	{
		extensions: ['ml', 'mli', 'mll', 'mly'],
		id: 'ocaml',
		name: 'OCaml',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/mllike')).oCaml,
		),
	},
	{
		extensions: ['octave', 'mat'],
		id: 'octave',
		name: 'Octave',
		aliases: ['matlab'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/octave')).octave,
		),
	},
	{
		extensions: ['oz'],
		id: 'oz',
		name: 'Oz',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/oz')).oz,
		),
	},
	{
		extensions: ['pas', 'pp', 'dpr', 'dpk', 'lpr'],
		id: 'pascal',
		name: 'Pascal',
		aliases: ['delphi'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/pascal')).pascal,
		),
	},
	{
		extensions: ['pegjs', 'peggy'],
		id: 'pegjs',
		name: 'PEG.js',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/pegjs')).pegjs,
		),
	},
	{
		extensions: ['pl', 'pm', 't', 'pod'],
		id: 'perl',
		name: 'Perl',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/perl')).perl,
		),
	},
	{
		extensions: ['php', 'php3', 'php4', 'php5', 'phtml'],
		id: 'php',
		name: 'PHP',
		load: async () => (await import('@codemirror/lang-php')).php(),
	},
	{
		extensions: ['pig'],
		id: 'pig',
		name: 'Pig',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/pig')).pig,
		),
	},
	{
		extensions: ['ps1', 'psd1', 'psm1'],
		id: 'powershell',
		name: 'PowerShell',
		aliases: ['pwsh'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/powershell'))
					.powerShell,
		),
	},
	{
		extensions: ['proto'],
		id: 'protobuf',
		name: 'Protobuf',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/protobuf'))
					.protobuf,
		),
	},
	{
		extensions: ['pug', 'jade'],
		id: 'pug',
		name: 'Pug',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/pug')).pug,
		),
	},
	{
		extensions: ['epp'],
		id: 'puppet',
		name: 'Puppet',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/puppet')).puppet,
		),
	},
	{
		extensions: ['py', 'pyi', 'pyw', 'pyx'],
		id: 'python',
		name: 'Python',
		aliases: ['python3', 'py3'],
		files: ['SConstruct', 'SConscript', 'wscript'],
		load: async () =>
			marked(
				(await import('@codemirror/lang-python')).python(),
				(tags) => ({
					'Decorator/At Decorator/VariableName': tags.annotation,
				}),
			),
	},
	{
		extensions: ['q'],
		id: 'q',
		name: 'q',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/q')).q,
		),
	},
	{
		extensions: ['r', 'rprofile'],
		id: 'r',
		name: 'R',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/r')).r,
		),
	},
	{
		extensions: ['rb', 'rake', 'gemspec', 'ru', 'podspec'],
		id: 'ruby',
		name: 'Ruby',
		files: [
			'Gemfile',
			'Rakefile',
			'Podfile',
			'Vagrantfile',
			'Brewfile',
			'Guardfile',
			'Fastfile',
		],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/ruby')).ruby,
		),
	},
	{
		extensions: ['rs'],
		id: 'rust',
		name: 'Rust',
		load: async () =>
			marked((await import('@codemirror/lang-rust')).rust(), (tags) => ({
				// `#[derive(Debug)]`, whole: what is inside it is not told apart
				'Attribute!': tags.annotation,
			})),
	},
	{
		extensions: ['sas'],
		id: 'sas',
		name: 'SAS',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/sas')).sas,
		),
	},
	{
		extensions: ['sass'],
		id: 'sass',
		name: 'Sass',
		// the one that is written with no braces
		load: async () =>
			(await import('@codemirror/lang-sass')).sass({ indented: true }),
	},
	{
		extensions: ['scala', 'sc', 'sbt'],
		id: 'scala',
		name: 'Scala',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clike')).scala,
		),
	},
	{
		extensions: ['scss'],
		id: 'scss',
		name: 'SCSS',
		load: async () => (await import('@codemirror/lang-sass')).sass(),
	},
	{
		extensions: ['scm', 'ss', 'rkt'],
		id: 'scheme',
		name: 'Scheme',
		aliases: ['racket'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/scheme')).scheme,
		),
	},
	{
		extensions: ['sh', 'bash', 'zsh', 'ksh', 'fish', 'bats'],
		id: 'shell',
		name: 'Shell',
		aliases: ['shellscript', 'console', 'sh-session'],
		files: [
			'.bashrc',
			'.bash_profile',
			'.bash_aliases',
			'.profile',
			'.zshrc',
			'.zprofile',
			'.zshenv',
			'PKGBUILD',
			'.envrc',
		],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/shell')).shell,
		),
	},
	{
		extensions: ['st'],
		id: 'smalltalk',
		name: 'Smalltalk',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/smalltalk'))
					.smalltalk,
		),
	},
	{
		extensions: ['sml', 'sig', 'fun'],
		id: 'sml',
		name: 'Standard ML',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/mllike')).sml,
		),
	},
	{
		extensions: [],
		id: 'solr',
		name: 'Solr',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/solr')).solr,
		),
	},
	{
		extensions: ['rq', 'sparql'],
		id: 'sparql',
		name: 'SPARQL',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/sparql')).sparql,
		),
	},
	{
		extensions: ['sql', 'ddl', 'dml', 'psql', 'pgsql'],
		id: 'sql',
		name: 'SQL',
		aliases: ['postgres', 'postgresql', 'mysql', 'sqlite', 'tsql', 'plsql'],
		load: async () => (await import('@codemirror/lang-sql')).sql(),
	},
	{
		extensions: ['nut'],
		id: 'squirrel',
		name: 'Squirrel',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/clike')).squirrel,
		),
	},
	{
		extensions: ['styl'],
		id: 'stylus',
		name: 'Stylus',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/stylus')).stylus,
		),
	},
	{
		extensions: ['swift'],
		id: 'swift',
		name: 'Swift',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/swift')).swift,
		),
	},
	{
		extensions: ['tcl', 'tk'],
		id: 'tcl',
		name: 'Tcl',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/tcl')).tcl,
		),
	},
	{
		extensions: ['tex', 'latex', 'sty', 'ltx', 'bib'],
		id: 'tex',
		name: 'LaTeX',
		aliases: ['latex'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/stex')).stex,
		),
	},
	{
		extensions: ['textile'],
		id: 'textile',
		name: 'Textile',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/textile')).textile,
		),
	},
	{
		extensions: ['toml'],
		id: 'toml',
		name: 'TOML',
		files: ['Pipfile', 'Cargo.lock', 'poetry.lock', 'uv.lock'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/toml')).toml,
		),
	},
	{
		extensions: ['troff', 'roff', 'man'],
		id: 'troff',
		name: 'Troff',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/troff')).troff,
		),
	},
	{
		extensions: ['tsx'],
		id: 'tsx',
		name: 'TSX',
		load: script({ jsx: true, typescript: true }),
	},
	{
		extensions: ['ttl'],
		id: 'turtle',
		name: 'Turtle',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/turtle')).turtle,
		),
	},
	{
		extensions: ['ts', 'cts', 'mts'],
		id: 'typescript',
		name: 'TypeScript',
		load: script({ typescript: true }),
	},
	{
		extensions: ['vb', 'bas', 'frm'],
		id: 'vb',
		name: 'Visual Basic',
		aliases: ['vbnet', 'visualbasic'],
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/vb')).vb,
		),
	},
	{
		extensions: ['vbs', 'asp'],
		id: 'vbscript',
		name: 'VBScript',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/vbscript'))
					.vbScript,
		),
	},
	{
		extensions: ['vtl', 'vm'],
		id: 'velocity',
		name: 'Velocity',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/velocity'))
					.velocity,
		),
	},
	{
		extensions: ['v', 'sv', 'svh', 'vh'],
		id: 'verilog',
		name: 'Verilog',
		aliases: ['systemverilog'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/verilog')).verilog,
		),
	},
	{
		extensions: ['vhd', 'vhdl'],
		id: 'vhdl',
		name: 'VHDL',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/vhdl')).vhdl,
		),
	},
	{
		extensions: ['vue'],
		id: 'vue',
		name: 'Vue',
		load: async () => (await import('@codemirror/lang-vue')).vue(),
	},
	{
		extensions: ['wat', 'wast'],
		id: 'wast',
		name: 'WebAssembly',
		aliases: ['wasm'],
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/wast')).wast,
		),
	},
	{
		extensions: ['webidl'],
		id: 'webidl',
		name: 'WebIDL',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/webidl')).webIDL,
		),
	},
	{
		extensions: [
			'xml',
			'svg',
			'xsd',
			'xsl',
			'xslt',
			'wsdl',
			'xaml',
			'bpmn',
			'bpmn2',
			'dmn',
			'csproj',
			'vbproj',
			'fsproj',
			'props',
			'targets',
			'nuspec',
			'resx',
			'config',
			'plist',
			'rss',
			'atom',
			'kml',
			'gpx',
			'pom',
		],
		id: 'xml',
		name: 'XML',
		load: async () => (await import('@codemirror/lang-xml')).xml(),
	},
	{
		extensions: ['xq', 'xql', 'xqm', 'xqy', 'xquery'],
		id: 'xquery',
		name: 'XQuery',
		load: legacy(
			async () =>
				(await import('@codemirror/legacy-modes/mode/xquery')).xQuery,
		),
	},
	{
		extensions: ['yaml', 'yml'],
		id: 'yaml',
		name: 'YAML',
		files: ['.clang-format', '.clang-tidy', 'pnpm-lock.yaml'],
		load: async () => (await import('@codemirror/lang-yaml')).yaml(),
	},
	{
		extensions: ['z80'],
		id: 'z80',
		name: 'Z80',
		load: legacy(
			async () => (await import('@codemirror/legacy-modes/mode/z80')).z80,
		),
	},
];

const index = (keysOf: (language: Language) => readonly string[]) =>
	new Map(
		LANGUAGES.flatMap((language) =>
			keysOf(language).map(
				(key) => [key.toLowerCase(), language] as const,
			),
		),
	);

const BY_EXTENSION = index(({ extensions }) => extensions);
const BY_FILE = index(({ files = [] }) => files);
const BY_NAME = index(({ aliases = [], id, name }) => [id, name, ...aliases]);

/** Names that go on after what they are: `Dockerfile.dev`, `.env.local`. */
const PREFIXES: ReadonlyArray<readonly [prefix: string, file: string]> = [
	['dockerfile.', 'dockerfile'],
	['makefile.', 'makefile'],
	['jenkinsfile.', 'jenkinsfile'],
	['.env.', '.env'],
];

/** A log that was put aside: `app.log.1`, `app.log.2026-12-25`. */
const OLD_LOG = /\.log[-.]\d[\w\-.]*$/u;

/**
 * The language of a file, by its whole name or by its extension.
 *
 * @param name - the name of the file, in lower case and with no folder
 * @param extension - its extension
 *
 * @returns its language; nothing when it is not a known one
 */
export const byFile = (name: string, extension: string) => {
	const prefix = PREFIXES.find(([start]) => name.startsWith(start));

	return (
		BY_FILE.get(prefix ? prefix[1] : name) ??
		BY_EXTENSION.get(OLD_LOG.test(name) ? 'log' : extension)
	);
};

/**
 * The language a block of code names: by its name, or by an extension.
 *
 * @param name - what the block says
 *
 * @returns its language; nothing when it is not a known one
 */
export const byName = (name: string) => {
	const key = name.trim().toLowerCase();

	return BY_NAME.get(key) ?? BY_EXTENSION.get(key);
};
