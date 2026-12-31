/*
 * What some languages are written with, for the ones whose grammar offers nothing: their
 * words, and the blocks one writes all the time (`${}` is a place to fill).
 */
import { type LanguageId } from '../viewers/language.model.ts';

const C =
	'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while include define ifdef ifndef endif';

/** The words of each language, split by a space. */
export const KEYWORDS: Partial<Record<LanguageId, string>> = {
	c: C,
	cpp: `${C} bool catch class constexpr consteval decltype delete explicit export false final friend mutable namespace new noexcept nullptr operator override private protected public requires static_cast template this throw true try typename using virtual`,
	csharp: 'abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach get global if implicit in init int interface internal is lock long nameof namespace new null object operator out override params private protected public readonly record ref required return sbyte sealed set short sizeof static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile when where while with yield',
	dart: 'abstract as assert async await break case catch class const continue default do dynamic else enum export extends extension external factory false final finally for get if implements import in interface is late library mixin new null on operator part required rethrow return set static super switch sync this throw true try typedef var void while with yield',
	dockerfile:
		'ADD ARG CMD COPY ENTRYPOINT ENV EXPOSE FROM HEALTHCHECK LABEL ONBUILD RUN SHELL STOPSIGNAL USER VOLUME WORKDIR',
	java: 'abstract assert boolean break byte case catch char class continue default do double else enum extends false final finally float for if implements import instanceof int interface long native new null package permits private protected public record return sealed short static strictfp super switch synchronized this throw throws transient true try var void volatile while yield',
	kotlin: 'abstract actual annotation as break by catch class companion const constructor continue crossinline data do else enum expect external false final finally for fun get if import in infix init inline inner interface internal is lateinit null object open operator out override package private protected public reified return sealed set super suspend tailrec this throw true try typealias val value var vararg when where while',
	lua: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while',
	objectscript:
		'As Break Catch Class ClassMethod Continue Do Else ElseIf Extends For ForEach Halt Hang If Include Index Job Kill Lock Merge Method New Parameter Property Query Quit Read Return Set Storage TCommit Throw Trigger TRollback Try TStart Use While Write XData Zwrite %Boolean %Integer %Library %OnNew %Persistent %RegisteredObject %SQL %Status %String $$$ISERR $$$OK $$$ThrowOnError $Case $Char $Data $Extract $Find $Get $Horolog $IsObject $Length $List $ListBuild $ListGet $Order $Piece $Select $System $Translate $ZConvert $ZDateTime',
	php: 'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enum extends false final finally fn for foreach function global if implements include instanceof insteadof interface isset list match namespace new null or print private protected public readonly require require_once return static string switch throw trait true try unset use var void while xor yield',
	powershell:
		'Begin Break Catch Class Continue Data Do DynamicParam Else ElseIf End Enum Exit Filter Finally For ForEach Function If In Param Process Return Switch Throw Trap Try Until Using While ForEach-Object Where-Object Select-Object Sort-Object Get-ChildItem Get-Content Set-Content Join-Path Test-Path Write-Host Write-Output Write-Error New-Item Remove-Item Copy-Item Move-Item ConvertTo-Json ConvertFrom-Json Invoke-RestMethod Start-Process $true $false $null $PSScriptRoot $env:',
	ruby: 'alias and attr_accessor attr_reader attr_writer begin break case class def defined? do else elsif end ensure extend false for if in include module next nil not or private protected public raise redo require require_relative rescue retry return self super then true undef unless until when while yield',
	rust: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while bool char f32 f64 i32 i64 isize str String u8 u32 u64 usize Box Err None Ok Option Result Some Vec',
	shell: 'break case continue do done echo elif else esac eval exec exit export fi for function getopts if in local printf read readonly return select set shift source test then trap unset until while',
	swift: 'actor any as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate final for func guard if import in indirect init inout internal is lazy let mutating nil open operator override private protocol public repeat required rethrows return self Self some static struct subscript super switch throw throws true try typealias unowned var weak where while',
};

type Snippet = readonly [label: string, template: string, about: string];

const BLOCKS: readonly Snippet[] = [
	['if', 'if (${condition}) {\n\t${}\n}', 'if (…) { … }'],
	[
		'ifelse',
		'if (${condition}) {\n\t${}\n} else {\n\t${}\n}',
		'if (…) { … } else { … }',
	],
	['while', 'while (${condition}) {\n\t${}\n}', 'while (…) { … }'],
	[
		'switch',
		'switch (${value}) {\n\tcase ${one}:\n\t\t${}\n\t\tbreak;\n\tdefault:\n}',
		'switch (…) { … }',
	],
];
const COUNTED: Snippet = [
	'for',
	'for (int ${i} = 0; ${i} < ${count}; ${i}++) {\n\t${}\n}',
	'for (…; …; …) { … }',
];
const CAUGHT = (type: string): Snippet => [
	'try',
	`try {\n\t\${}\n} catch (${type} \${error}) {\n\t\${}\n}`,
	'try { … } catch { … }',
];
const SCRIPT: readonly Snippet[] = [
	['arrow', 'const ${name} = (${args}) => {\n\t${}\n};', 'const … = () => { … }'],
	['log', 'console.log(${});', 'console.log(…)'],
	[
		'test',
		"test('${name}', () => {\n\t${}\n});",
		'test(…, () => { … })',
	],
	[
		'trycatch',
		'try {\n\t${}\n} catch (${error}) {\n\t${}\n}',
		'try { … } catch { … }',
	],
	['importfrom', "import { ${name} } from '${module}';", 'import { … } from …'],
];

/** The blocks of each language: its name, what it writes, and how it is told. */
export const SNIPPETS: Partial<Record<LanguageId, readonly Snippet[]>> = {
	c: [...BLOCKS, COUNTED],
	cpp: [...BLOCKS, COUNTED, CAUGHT('const std::exception&')],
	csharp: [
		...BLOCKS,
		COUNTED,
		CAUGHT('Exception'),
		[
			'foreach',
			'foreach (var ${item} in ${items})\n{\n\t${}\n}',
			'foreach (… in …) { … }',
		],
		['prop', 'public ${string} ${Name} { get; set; }', 'public … { get; set; }'],
		['class', 'public class ${Name}\n{\n\t${}\n}', 'public class … { … }'],
	],
	java: [
		...BLOCKS,
		COUNTED,
		CAUGHT('Exception'),
		['foreach', 'for (${var} ${item} : ${items}) {\n\t${}\n}', 'for (… : …) { … }'],
		['class', 'public class ${Name} {\n\t${}\n}', 'public class … { … }'],
		[
			'main',
			'public static void main(String[] args) {\n\t${}\n}',
			'public static void main',
		],
	],
	javascript: SCRIPT,
	jsx: SCRIPT,
	kotlin: [
		...BLOCKS.slice(0, 3),
		['fun', 'fun ${name}(${args}) {\n\t${}\n}', 'fun …() { … }'],
		['when', 'when (${value}) {\n\t${one} -> ${}\n\telse -> ${}\n}', 'when (…) { … }'],
	],
	objectscript: [
		[
			'ClassMethod',
			'ClassMethod ${Name}(${args}) As ${%Status}\n{\n\tset sc = $$$OK\n\ttry {\n\t\t${}\n\t} catch ex {\n\t\tset sc = ex.AsStatus()\n\t}\n\treturn sc\n}',
			'ClassMethod … { try { … } }',
		],
		['Try', 'try {\n\t${}\n} catch ${ex} {\n\t${}\n}', 'try { … } catch { … }'],
		[
			'Order',
			'set ${key} = ""\nfor {\n\tset ${key} = $order(${^Global}(${key}))\n\tquit:${key}=""\n\t${}\n}',
			'for { $order(…) }',
		],
	],
	php: [
		...BLOCKS,
		CAUGHT('\\Throwable'),
		['foreach', 'foreach ($${items} as $${item}) {\n\t${}\n}', 'foreach (… as …) { … }'],
		['function', 'function ${name}(${args}) {\n\t${}\n}', 'function …() { … }'],
	],
	powershell: [
		...BLOCKS.slice(0, 3),
		['function', 'function ${Verb-Noun} {\n\tparam (\n\t\t${}\n\t)\n\n\t${}\n}', 'function … { param (…) }'],
		['foreach', 'foreach ($${item} in $${items}) {\n\t${}\n}', 'foreach (… in …) { … }'],
		['try', 'try {\n\t${}\n} catch {\n\t${}\n}', 'try { … } catch { … }'],
	],
	rust: [
		['fn', 'fn ${name}(${args}) -> ${Type} {\n    ${}\n}', 'fn …() -> … { … }'],
		['match', 'match ${value} {\n    ${pattern} => ${},\n    _ => ${},\n}', 'match … { … }'],
		['impl', 'impl ${Type} {\n    ${}\n}', 'impl … { … }'],
		['struct', 'struct ${Name} {\n    ${field}: ${Type},\n}', 'struct … { … }'],
		[
			'tests',
			'#[cfg(test)]\nmod tests {\n    use super::*;\n\n    #[test]\n    fn ${name}() {\n        ${}\n    }\n}',
			'#[cfg(test)] mod tests',
		],
	],
	shell: [
		['if', 'if [ ${condition} ]; then\n\t${}\nfi', 'if …; then … fi'],
		['for', 'for ${item} in ${items}; do\n\t${}\ndone', 'for … in …; do … done'],
		['while', 'while ${condition}; do\n\t${}\ndone', 'while …; do … done'],
		['case', 'case "${value}" in\n\t${one}) ${} ;;\n\t*) ${} ;;\nesac', 'case … in … esac'],
		['function', '${name}() {\n\t${}\n}', '…() { … }'],
	],
	tsx: SCRIPT,
	typescript: [
		...SCRIPT,
		['interface', 'interface ${Name} {\n\t${}\n}', 'interface … { … }'],
	],
	yaml: [],
};
