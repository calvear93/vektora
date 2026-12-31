import { type ClaudeAccount } from '../../../ipc/ipc.model.ts';
import { TAB_COLORS, type TabColor } from '../../workspace/tabs.model.ts';

/** The account of the person as it always was: the one with no entry of its own. */
export const MAIN_ACCOUNT = '';

/** The folder Claude keeps the main one in. */
const MAIN_FOLDER = '~/.claude';

const comparable = (folder: string) =>
	folder.trim().toLowerCase().split(/[/\\]+/u).filter(Boolean).join('/');

/** A name as part of a folder: its letters and digits, with a dash between words. */
const slugOf = (label: string) =>
	label
		.normalize('NFD')
		.replaceAll(/\p{M}/gu, '')
		.toLowerCase()
		.replaceAll(/[^\da-z]+/gu, '-')
		.replaceAll(/^-|-$/gu, '');

/**
 * The folder proposed for an account, by its name.
 *
 * @param label - the name
 *
 * @returns the folder, beside the one of the main account
 */
export const folderFor = (label: string) => {
	const slug = slugOf(label);

	return slug ? `${MAIN_FOLDER}-${slug}` : '';
};

/** Why an account cannot be as it was written. */
export type AccountProblem = 'folder' | 'name' | 'taken';

/**
 * Looks for what is wrong with an account before it is kept: two in one folder would be
 * the same one.
 *
 * @param account - its name and its folder
 * @param others - the accounts there are, without it
 *
 * @returns what is wrong; nothing when it is well
 */
export const accountProblem = (
	{ configDir, label }: Pick<ClaudeAccount, 'configDir' | 'label'>,
	others: readonly ClaudeAccount[],
): AccountProblem | undefined => {
	const folder = comparable(configDir);

	if (!label.trim()) return 'name';
	// a whole path: one that depends on where the app starts would be another each time
	if (!/^\s*(?:~|[a-z]:)?[/\\]+[^\s/\\]/iu.test(configDir)) return 'folder';
	if (
		folder === MAIN_FOLDER ||
		folder.endsWith('/.claude') ||
		others.some((other) => comparable(other.configDir) === folder)
	)
		return 'taken';

	return undefined;
};

/** The first colour no account has; the first of all, once they are all taken. */
export const freeColor = (accounts: readonly ClaudeAccount[]): TabColor =>
	TAB_COLORS.find((color) => accounts.every((one) => one.color !== color)) ??
	TAB_COLORS[0];
