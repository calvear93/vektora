/*
 * Where what depends on the folder or on the machine is looked for (`complete.rs`), for
 * each thing a program is given.
 */
import { type Spot } from './spec.model.ts';

/** A program, a subcommand of it, the name of what it is given, and where to look. */
type Rule = [
	program: RegExp,
	path: RegExp,
	name: RegExp,
	sources: readonly string[],
];

const ANY = /^/u;
const NODE = /^(?:bun|npm|pnpm|yarn)$/u;

/** The first one that fits says it. */
const RULES: readonly Rule[] = [
	[/^git$/u, /^(?:add|clean|restore|rm|stage)$/u, ANY, ['git:changed', 'basic:files']],
	[/^git$/u, /^(?:checkout|diff)$/u, /file|pathspec/iu, ['git:branches', 'git:changed']],
	[/^git$/u, /^(?:commit|reset)$/u, /path|^$/iu, ['git:staged', 'git:commits']],
	[/^git$/u, /^stash (?:apply|drop|pop|show)$/u, ANY, ['git:stashes']],
	[/^git$/u, /^branch$/u, ANY, ['git:local']],
	[/^git$/u, /^tag$/u, ANY, ['git:tags']],
	[/^git$/u, /^(?:checkout|merge|rebase|switch|worktree)/u, ANY, ['git:branches']],
	[/^git$/u, /^(?:bisect|blame|cherry-pick|log|revert|show)/u, ANY, ['git:commits', 'git:branches']],
	[/^git$/u, /^push$/u, /branch/iu, ['git:local']],
	[/^git$/u, ANY, /stash/iu, ['git:stashes']],
	[/^git$/u, ANY, /remote/iu, ['git:remotes']],
	[/^git$/u, ANY, /base|branch|start point|upstream/iu, ['git:branches']],
	[/^git$/u, ANY, /tag/iu, ['git:tags']],
	[/^git$/u, ANY, /bad|commit|good|object|range|rev|since|tree|until/iu, ['git:commits', 'git:branches', 'git:tags']],

	[NODE, /^(?:run|run-script)$/u, ANY, ['packages:scripts']],
	[NODE, /^(?:dlx|exec|x)$/u, ANY, ['packages:bins']],
	[NODE, ANY, /filter|workspace/iu, ['packages:workspaces']],
	[NODE, /^(?:bugs|docs|explore|link|list|ls|outdated|patch|remove|rm|un|uninstall|unlink|up|update|upgrade|why)$/u, ANY, ['packages:dependencies']],
	[NODE, ANY, /script/iu, ['packages:scripts']],
	[/^yarn$/u, /^$/u, ANY, ['packages:scripts']],
	[/^npx$/u, ANY, /command|^$/iu, ['packages:bins']],

	[/^deno$/u, /^task$/u, ANY, ['runtimes:deno']],
	[/^(?:bun|deno|node)$/u, ANY, /entry|file|script/iu, ['basic:files']],

	[/^python$/u, ANY, /^module$/iu, ['python:modules']],
	[/^python$/u, ANY, /script/iu, ['basic:files']],
	[/^pip$/u, ANY, /constraint|requirement/iu, ['python:requirements', 'basic:files']],
	[/^(?:pip|uv)$/u, /^(?:pip )?(?:freeze|list|show|uninstall)$/u, ANY, ['python:installed']],
	[/^(?:poetry|uv)$/u, /^remove$/u, ANY, ['python:installed']],

	[/^cargo$/u, ANY, /^(?:exclude|package|spec)$/iu, ['native:crates']],
	[/^cargo$/u, ANY, /^features$/iu, ['native:features']],
	[/^cargo$/u, ANY, /^bin$/iu, ['native:bins']],
	[/^cargo$/u, ANY, /^example$/iu, ['native:examples']],
	[/^cargo$/u, ANY, /^test$/iu, ['native:tests']],
	[/^cargo$/u, ANY, /^bench$/iu, ['native:benches']],
	[/^cargo$/u, /^(?:remove|rm|update)$/u, ANY, ['native:dependencies']],
	[/^dotnet$/u, ANY, /project|solution/iu, ['native:projects']],
	[/^dotnet$/u, /^run$/u, /name|profile/iu, ['native:profiles']],

	[/^make$/u, ANY, /target/iu, ['tasks:make']],
	[/^just$/u, ANY, /arg|recipe/iu, ['tasks:just']],
	[/^docker(?:-compose)?$/u, /^(?:compose(?: |$)|(?!.* ).*$)/u, /^services?$/iu, ['tasks:services']],

	[/^(?:scp|sftp|ssh)$/u, ANY, /destination|file|host|source|target|user/iu, ['ssh:hosts']],

	[/^docker$/u, /^(?:container (?:rm|start)|rm|start)$/u, ANY, ['docker:containers']],
	[/^docker$/u, /^context/u, ANY, ['docker:contexts']],
	[/^docker$/u, /^(?:create|history|image|pull|push|rmi|run|save|tag)/u, /image|name|^$/iu, ['docker:images']],
	[/^docker$/u, ANY, /network/iu, ['docker:networks']],
	[/^docker$/u, ANY, /volume/iu, ['docker:volumes']],
	[/^docker$/u, ANY, /container/iu, ['docker:running']],
	[/^docker$/u, ANY, /image/iu, ['docker:images']],
	[/^kubectl$/u, ANY, /context/iu, ['docker:kube-contexts']],
	[/^kubectl$/u, ANY, /namespace/iu, ['docker:namespaces']],
	[/^kubectl$/u, ANY, /pod/iu, ['docker:pods']],
	[/^kubectl$/u, ANY, /node/iu, ['docker:nodes']],
	[/^kubectl$/u, ANY, /deployment/iu, ['docker:deployments']],
	[/^kubectl$/u, /^logs$/u, ANY, ['docker:pods']],
	[/^helm$/u, /^(?:get|history|rollback|status|uninstall|upgrade)/u, /name|release/iu, ['docker:releases']],

	[/^gh$/u, /^pr/u, /branch|number|url/iu, ['cloud:pulls']],
	[/^gh$/u, /^issue/u, /issue|number|url/iu, ['cloud:issues']],
	[/^az$/u, ANY, /subscription/iu, ['cloud:subscriptions']],
	[/^az$/u, ANY, /group/iu, ['cloud:groups']],

	[/^(?:fnm|nvm)$/u, /^(?:alias|default|exec|run|uninstall|use)$/u, ANY, ['machine:node-versions']],
	[/^wsl$/u, ANY, /distro/iu, ['machine:distros']],
	[/^scoop$/u, /^(?:cleanup|hold|info|prefix|reset|unhold|uninstall|update)$/u, ANY, ['machine:scoop-apps']],
];

/** The options whose value Fig does not tell what it is, by what they are called. */
const BY_OPTION: readonly [program: RegExp, option: RegExp, sources: readonly string[]][] = [
	[/^git$/u, /^(?:--delete|-D|-d)$/u, ['git:local']],
	[/^(?:npm|pnpm|yarn)$/u, /^(?:--filter|--workspace|-F|-w)$/u, ['packages:workspaces']],
	[/^pip$/u, /^(?:--constraint|--requirement|-c|-r)$/u, ['python:requirements', 'basic:files']],
	[/^python$/u, /^-m$/u, ['python:modules']],
	[/^kubectl$/u, /^(?:--namespace|-n)$/u, ['docker:namespaces']],
	[/^kubectl$/u, /^--context$/u, ['docker:kube-contexts']],
	[/^az$/u, /^--subscription$/u, ['cloud:subscriptions']],
	[/^az$/u, /^(?:--resource-group|-g)$/u, ['cloud:groups']],
	[/^dotnet$/u, /^--project$/u, ['native:projects']],
	[/^dotnet$/u, /^(?:--launch-profile|-lp)$/u, ['native:profiles']],
	[/^wsl$/u, /^(?:--distribution|--set-default|--terminate|--unregister|-d|-s|-t)$/u, ['machine:distros']],
];

/**
 * Where to look for what comes next in a command.
 *
 * @param program - the program
 * @param spot - where in it the command is
 *
 * @returns the sources, the likeliest first
 */
export const sourcesOf = (program: string, spot: Spot): readonly string[] => {
	const { arg, node, option, path } = spot;

	if (option) {
		const own = BY_OPTION.find(
			([programs, options]) =>
				programs.test(program) && option.n.some((one) => options.test(one)),
		);

		if (own) return own[2];
	}

	const files = arg?.t === undefined ? [] : [`basic:${arg.t}`];

	// an option that is told nothing of what it takes: the rules of its command would lie
	if (option && !arg?.n) return files;
	if (!arg && !option && (node.s?.length ?? 0) > 0) return files;

	const rule = RULES.find(
		([programs, paths, names]) =>
			programs.test(program) &&
			paths.test(path) &&
			names.test(arg?.n ?? ''),
	);

	// an option takes what its name says, never what its command does
	if (option && rule?.[2] === ANY) return files;

	return rule ? [...new Set([...rule[3], ...files])] : files;
};
