import { errorWords } from '../../ipc/error-words.ts';
import {
	Alert,
	Badge,
	type BadgeProps,
	Button,
	DropdownMenu,
	DropdownMenuSeparator,
	SettingsGroup,
	Switch,
	toast,
	useConfirm,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	type ClaudeServer,
	type ClaudeView,
	type ServerState,
} from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { draftOf } from '../../store/config.store.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { MenuEntry } from '../menus/menu.model.ts';
import { shownAccountAtom } from './accounts/accounts.store.ts';
import {
	accessAtom,
	changeAccessAtom,
	changeServerAtom,
	claudeFolderAtom,
	loginServerAtom,
	removeOwnServerAtom,
} from './claude.store.ts';
import styles from './Claude.module.css';
import { ServerDialog } from './ServerDialog.tsx';
import { givenNames, serverText } from './servers.model.ts';

const STATE_TONES: Record<ServerState, BadgeProps['tone']> = {
	hidden: 'neutral',
	off: 'neutral',
	on: 'success',
	pending: 'warning',
	rejected: 'danger',
};

/** What a test said of a server. */
type Answer = { isOk: boolean; status: string } | 'testing';

interface EntryProps {
	children: ReactNode;
	/** The names of what it is given. */
	given: readonly string[];
	name: string;
	target: string;
	badges?: ReactNode;
	/** What is said under it. */
	note?: ReactNode;
}

const Entry = ({ badges, children, given, name, note, target }: EntryProps) => {
	const texts = useAppTexts().claude;

	return (
		<li className={styles.entry}>
			<div className={styles.what}>
				<span className={styles.head}>
					<span className={styles.name}>{name}</span>
					{badges}
				</span>
				<code className={styles.target}>{target}</code>
				{given.length > 0 && (
					<span className={styles.note}>
						{texts.given(given.join(', '))}
					</span>
				)}
				{note}
			</div>
			<div className={styles.actions}>{children}</div>
		</li>
	);
};

const keyOf = ({ file, name, scope }: ClaudeServer) =>
	`${scope}:${file}:${name}`;

/**
 * The MCP servers of Claude in the folder on show, and the ones that are only of
 * Vektora. None is started here but by the button that tests it.
 *
 * @param props - servers group props
 * @param props.view - what Claude is set to
 *
 * @returns servers group
 */
export const ServersGroup = ({ view }: { view: ClaudeView }) => {
	const texts = useAppTexts().claude;
	const confirm = useConfirm();
	const folder = useAtomValue(claudeFolderAtom);
	const accountId = useAtomValue(shownAccountAtom);
	const own = useAtomValue(draftOf('agents'))?.agents.servers ?? {};
	const access = useAtomValue(accessAtom);
	const change = useSetAtom(changeServerAtom);
	const changeAccess = useSetAtom(changeAccessAtom);
	const removeOwn = useSetAtom(removeOwnServerAtom);
	const login = useSetAtom(loginServerAtom);
	const [answers, setAnswers] = useState<Record<string, Answer | undefined>>(
		{},
	);
	const [isAdding, setIsAdding] = useState(false);
	const servers = usePages(view.servers);
	const ownServers = usePages(Object.entries(own));

	const test = async (server: ClaudeServer) => {
		const key = `${accountId}|${folder}|${keyOf(server)}`;
		const say = (answer: Answer) =>
			setAnswers((held) => ({ ...held, [key]: answer }));

		say('testing');
		try {
			say(await ipc().claude.test(
					folder || null,
					server.name,
					accountId || undefined,
				));
		} catch (error) {
			say({
				isOk: false,
				status: errorWords(error),
			});
		}
	};

	const tell = async (work: Promise<unknown>, said: string) => {
		try {
			await work;
			toast(said, { tone: 'success' });
		} catch (error) {
			toast(errorWords(error), {
				tone: 'danger',
			});
		}
	};

	const remove = async ({ file, name, scope }: ClaudeServer) => {
		const isSure = await confirm({
			confirmLabel: texts.remove,
			message: texts.removeMessage(texts.scopes[scope], file),
			title: texts.removeTitle(name),
			tone: 'danger',
		});

		if (isSure)
			await tell(
				change({ name, scope, type: 'remove' }),
				texts.removed(name),
			);
	};

	const forget = async (name: string) => {
		const isSure = await confirm({
			confirmLabel: texts.remove,
			message: texts.removeOwnMessage,
			title: texts.removeTitle(name),
			tone: 'danger',
		});

		if (isSure) await tell(removeOwn(name), texts.removed(name));
	};

	return (
		<>
			<SettingsGroup title={texts.servers}>
				{view.hasManagedServers && (
					<Alert tone='info'>{texts.managedServers}</Alert>
				)}
				{view.servers.length === 0 && (
					<p className={styles.empty}>{texts.noServers}</p>
				)}
				<ul className={styles.list}>
					{servers.items.map((server) => {
						const { given, kind, name, scope, state, target } =
							server;
						const answer = answers[`${accountId}|${folder}|${keyOf(server)}`];

						return (
							<Entry
								given={given}
								key={keyOf(server)}
								name={name}
								target={target}
								badges={
									<>
										<Badge tone={STATE_TONES[state]}>
											{texts.states[state]}
										</Badge>
										<Badge>{texts.scopes[scope]}</Badge>
									</>
								}
								note={
									<>
										{state === 'pending' && (
											<span className={styles.note}>
												{texts.pendingHint}
											</span>
										)}
										{answer && answer !== 'testing' && (
											<span
												className={styles.answer}
												data-ok={answer.isOk}
												role='status'
											>
												{answer.status}
											</span>
										)}
									</>
								}
							>
								<Button
									aria-label={texts.testOf(name)}
									disabled={
										state === 'hidden' ||
										state === 'pending' ||
										state === 'rejected'
									}
									loading={answer === 'testing'}
									onClick={() => void test(server)}
									size='sm'
									variant='ghost'
								>
									{texts.test}
								</Button>
								<DropdownMenu
									align='end'
									icon='more'
									label={texts.menuOf(name)}
									variant='ghost'
								>
									{kind !== 'stdio' && (
										<>
											<MenuEntry
												icon={MENU_ICONS.connect}
												onSelect={() => login(name)}
											>
												{texts.login}
											</MenuEntry>
											<MenuEntry
												icon={MENU_ICONS.logout}
												onSelect={() =>
													void tell(
														change({
															name,
															type: 'logout',
														}),
														texts.loggedOut(name),
													)
												}
											>
												{texts.logout}
											</MenuEntry>
											<DropdownMenuSeparator />
										</>
									)}
									<MenuEntry
										disabled={scope === 'managed'}
										icon={MENU_ICONS.remove}
										onSelect={() => void remove(server)}
										tone='danger'
									>
										{texts.remove}
									</MenuEntry>
								</DropdownMenu>
							</Entry>
						);
					})}
				</ul>
				<ListPager {...servers.paging} />
				<p className={styles.note}>{texts.testHint}</p>
			</SettingsGroup>

			<SettingsGroup title={texts.ownServers}>
				<p className={styles.note}>
					{folder ? texts.ownHint : texts.ownPlaceHint}
				</p>
				<ul className={styles.list}>
					{ownServers.items.map(([name, server]) => (
						<Entry
							given={givenNames(server)}
							key={name}
							name={name}
							target={serverText(server)}
						>
							{folder && (
								<Switch
									aria-label={texts.giveOf(name)}
									checked={access.servers.includes(name)}
									onChange={(event) => {
										const isGiven = event.target.checked;

										void changeAccess(({ servers }) => ({
											servers: isGiven
												? [...servers, name]
												: servers.filter(
														(known) =>
															known !== name,
													),
										}));
									}}
								/>
							)}
							<Button
								iconOnly
								icon='trash'
								onClick={() => void forget(name)}
								size='sm'
								variant='ghost'
							>
								{texts.removeOf(name)}
							</Button>
						</Entry>
					))}
				</ul>
				<ListPager {...ownServers.paging} />
				{Object.keys(own).length === 0 && (
					<p className={styles.empty}>{texts.noServers}</p>
				)}
			</SettingsGroup>
			<Button
				icon='plus'
				onClick={() => setIsAdding(true)}
				variant='outlined'
			>
				{texts.add}
			</Button>
			{isAdding && (
				<ServerDialog
					onClose={() => setIsAdding(false)}
					runner={view.runner}
				/>
			)}
		</>
	);
};
