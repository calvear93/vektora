import {
	type Flow,
	type FlowStage,
	type FlowStep,
} from '../../ipc/ipc.model.ts';
import { newFlow, newStep } from './flow.model.ts';

/*
 * The flows people start from: each is a way of working that is worth repeating, and is
 * changed as any other once it is made.
 */

/** What the names of the templates are written with, in the language of the person. */
export interface TemplateTexts {
	bug: {
		approve: string;
		approveQuestion: string;
		fixer: string;
		name: string;
		reproducer: string;
		tester: string;
	};
	development: {
		approve: string;
		approveQuestion: string;
		developer: string;
		name: string;
		openPr: string;
		reviewer: string;
		security: string;
		tester: string;
	};
	refactor: {
		approve: string;
		approveQuestion: string;
		name: string;
		planner: string;
		tester: string;
		worker: string;
	};
	research: {
		code: string;
		name: string;
		risks: string;
		web: string;
		writer: string;
	};
	review: {
		approve: string;
		approveQuestion: string;
		correctness: string;
		fixer: string;
		name: string;
		security: string;
		simplicity: string;
	};
}

/** What an agent that only reads may do without asking. */
const READ_TOOLS = [
	'Read',
	'Grep',
	'Glob',
	'Bash(git status:*)',
	'Bash(git diff:*)',
	'Bash(git log:*)',
];

/** Some steps at the same time; the flow goes on once all of them are done. */
const together = (...steps: FlowStep[]): FlowStage => ({ join: 'all', steps });

/**
 * One agent writes the change, two look at it at the same time, the person approves, and
 * the pull request is opened and reviewed. What fails goes back to the one who wrote it,
 * with why.
 *
 * @param texts - the names of its steps
 * @param folder - the folder it works on
 *
 * @returns the flow
 */
export const developmentFlow = (
	{ development: texts }: TemplateTexts,
	folder = '',
): Flow => {
	const developer = newStep({
		color: 'blue',
		name: texts.developer,
		permissionMode: 'acceptEdits',
		prompt: 'Implement this in {folder}: {goal}\n{reason}',
	});
	const checks = [
		newStep({
			backTo: developer.id,
			color: 'green',
			name: texts.tester,
			onFail: 'back',
			prompt: 'Run the tests of {folder} and try what changed. It is done only when they pass.\nWhat was done: {delivery}',
		}),
		newStep({
			allowedTools: READ_TOOLS,
			backTo: developer.id,
			color: 'orange',
			name: texts.security,
			onFail: 'back',
			prompt: 'Review what changed in {folder} for secrets, injections and unsafe dependencies. Fail with what must be fixed.',
		}),
	];

	return newFlow({
		folder,
		name: texts.name,
		stages: [
			{ join: 'all', steps: [developer] },
			{ join: 'all', steps: checks },
			{
				join: 'all',
				steps: [
					newStep({
						color: 'orange',
						kind: 'gate',
						name: texts.approve,
						question: texts.approveQuestion,
					}),
				],
			},
			{
				join: 'all',
				steps: [
					newStep({
						color: 'blue',
						maxLoops: 2,
						name: texts.openPr,
						onFail: 'retry',
						prompt: 'Commit what changed in {folder} on a branch and open a pull request for: {goal}\n{reason}',
					}),
				],
			},
			{
				join: 'all',
				steps: [
					newStep({
						backTo: developer.id,
						color: 'purple',
						name: texts.reviewer,
						onFail: 'back',
						prompt: 'Review the pull request that was just opened: {delivery}\nFail with the blocking findings, if there are any.',
						allowedTools: [
							...READ_TOOLS,
							'Bash(gh pr view:*)',
							'Bash(gh pr diff:*)',
						],
					}),
				],
			},
		],
	});
};

/** A failure is reproduced with a test first, then fixed until that test passes. */
const bugFlow = ({ bug: texts }: TemplateTexts, folder: string) => {
	const fixer = newStep({
		color: 'blue',
		name: texts.fixer,
		permissionMode: 'acceptEdits',
		prompt: 'Fix the cause of this failure in {folder}, not only its symptom: {goal}\nHow it is reproduced: {delivery}\n{reason}',
	});

	return newFlow({
		folder,
		name: texts.name,
		stages: [
			together(
				newStep({
					color: 'orange',
					maxLoops: 2,
					name: texts.reproducer,
					onFail: 'retry',
					permissionMode: 'acceptEdits',
					prompt: 'Reproduce this failure in {folder} with a test that fails because of it, and change nothing else: {goal}\nDeliver how to run it and what you think the cause is.\n{reason}',
				}),
			),
			together(fixer),
			together(
				newStep({
					backTo: fixer.id,
					color: 'green',
					name: texts.tester,
					onFail: 'back',
					prompt: 'Run the test that reproduces the failure and all the others of {folder}. It is done only when they pass.\nWhat was done: {delivery}',
				}),
			),
			together(
				newStep({
					color: 'orange',
					kind: 'gate',
					name: texts.approve,
					question: texts.approveQuestion,
				}),
			),
		],
	});
};

/** Three look at what changed at the same time, each for one thing; then it is fixed. */
const reviewFlow = ({ review: texts }: TemplateTexts, folder: string) => {
	const reviewer = (name: string, color: string, what: string) =>
		newStep({
			color,
			name,
			allowedTools: READ_TOOLS,
			prompt: `Review what changed in {folder} ${what} Change nothing. Deliver each finding with its file, its line and how it fails, the worst first; say so when there are none.\nWhat to look at: {goal}`,
		});

	return newFlow({
		folder,
		name: texts.name,
		stages: [
			together(
				reviewer(
					texts.correctness,
					'blue',
					'for errors: cases it does not take, wrong results, races.',
				),
				reviewer(
					texts.security,
					'pink',
					'for secrets, injections, missing permissions and unsafe dependencies.',
				),
				reviewer(
					texts.simplicity,
					'purple',
					'for what is repeated, harder than it needs to be, or against the conventions of the repository.',
				),
			),
			together(
				newStep({
					color: 'orange',
					kind: 'gate',
					name: texts.approve,
					question: texts.approveQuestion,
				}),
			),
			together(
				newStep({
					color: 'green',
					name: texts.fixer,
					permissionMode: 'acceptEdits',
					prompt: 'Fix these findings in {folder}, and run its tests. Leave out the ones that are not true, and say why.\n{delivery}\n{reason}',
				}),
			),
		],
	});
};

/** The same question is looked into from three sides, and one writes what was found. */
const researchFlow = ({ research: texts }: TemplateTexts, folder: string) => {
	const reader = (name: string, color: string, prompt: string) =>
		newStep({
			color,
			name,
			prompt: `${prompt} Change nothing. Say where each thing you tell comes from.`,
			allowedTools: [...READ_TOOLS, 'WebSearch', 'WebFetch'],
		});

	return newFlow({
		folder,
		name: texts.name,
		stages: [
			together(
				reader(
					texts.code,
					'blue',
					'Find in {folder} what is there about this, and how it works today: {goal}',
				),
				reader(
					texts.web,
					'green',
					'Find in official documentation what is known about this, and the ways to do it: {goal}',
				),
				reader(
					texts.risks,
					'orange',
					'Find what could go wrong, what it would cost and what is not known about this: {goal}',
				),
			),
			together(
				newStep({
					color: 'purple',
					name: texts.writer,
					prompt: 'Write in one page what was found about this, with a recommendation first and its reasons after: {goal}\nWhat was found:\n{delivery}\n{reason}',
				}),
			),
		],
	});
};

/** The plan is approved before anything changes, and the tests say nothing broke. */
const refactorFlow = ({ refactor: texts }: TemplateTexts, folder: string) => {
	const worker = newStep({
		color: 'blue',
		name: texts.worker,
		permissionMode: 'acceptEdits',
		prompt: 'Follow this plan in {folder}, with no change in what the code does:\n{delivery}\nWhat was asked: {goal}\n{reason}',
	});

	return newFlow({
		folder,
		name: texts.name,
		stages: [
			together(
				newStep({
					color: 'purple',
					allowedTools: READ_TOOLS,
					name: texts.planner,
					prompt: 'Plan this change in {folder}, in small steps that leave the tests passing, and change nothing yet: {goal}',
				}),
			),
			together(
				newStep({
					color: 'orange',
					kind: 'gate',
					name: texts.approve,
					question: texts.approveQuestion,
				}),
			),
			together(worker),
			together(
				newStep({
					backTo: worker.id,
					color: 'green',
					name: texts.tester,
					onFail: 'back',
					prompt: 'Run the tests, the types and the linter of {folder}, and look for what now behaves in another way. It is done only when nothing does.\nWhat was done: {delivery}',
				}),
			),
		],
	});
};

/** What each template is called by, in the order they are offered. */
export const TEMPLATE_IDS = [
	'development',
	'bug',
	'review',
	'research',
	'refactor',
] as const;

export type TemplateId = (typeof TEMPLATE_IDS)[number];

const TEMPLATES: Record<
	TemplateId,
	(texts: TemplateTexts, folder: string) => Flow
> = {
	bug: bugFlow,
	development: developmentFlow,
	refactor: refactorFlow,
	research: researchFlow,
	review: reviewFlow,
};

/**
 * A new flow from a template.
 *
 * @param id - the template
 * @param texts - the names of its steps, in the language of the person
 * @param folder - the folder it works on
 *
 * @returns the flow
 */
export const flowFrom = (id: TemplateId, texts: TemplateTexts, folder = '') =>
	TEMPLATES[id](texts, folder);
