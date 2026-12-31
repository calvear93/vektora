import {
	Button,
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
	TagsInput,
	Textarea,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import styles from './GitSettings.module.css';

const LOOKS = ['text', 'compact'] as const;

/**
 * How commits are written.
 *
 * @returns the settings of the commits
 */
export const CommitSettings = () => {
	const { interface: texts } = useAppTexts();
	const config = useAtomValue(draftOf('git'));
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!config) return null;

	return (
		<SettingsGroup title={texts.groupCommits}>
			<SettingsRow hint={texts.commitStyleHint} label={texts.commitStyle}>
				<Switch
					checked={config.git.commitStyle === 'gitmoji'}
					onChange={(event) =>
						void updateConfig((current) => ({
							...current,
							git: {
								...current.git,
								commitStyle: event.target.checked
									? 'gitmoji'
									: 'plain',
							},
						}))
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.commitPromptHint}
				label={texts.commitPrompt}
			>
				<Textarea
					aria-label={texts.commitPrompt}
					defaultValue={config.git.commitPrompt}
					key={config.git.commitPrompt}
					onBlur={(event) => {
						const commitPrompt = event.target.value;

						if (commitPrompt !== config.git.commitPrompt)
							void updateConfig((current) => ({
								...current,
								git: { ...current.git, commitPrompt },
							}));
					}}
					placeholder={texts.commitPromptPlaceholder}
					rows={4}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * Which branches the person is told about, and how the branch and its remote are drawn.
 *
 * @returns the settings of the branches
 */
export const BranchSettings = () => {
	const { interface: texts } = useAppTexts();
	const config = useAtomValue(draftOf('git'));
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!config) return null;

	return (
		<SettingsGroup title={texts.groupBranches}>
			<SettingsRow
				hint={texts.sensitiveBranchesHint}
				label={texts.sensitiveBranches}
			>
				<TagsInput
					aria-label={texts.sensitiveBranches}
					maxTags={30}
					onValueChange={(names) =>
						void updateConfig((current) => ({
							...current,
							git: {
								...current.git,
								sensitiveBranches: [...names],
							},
						}))
					}
					size='sm'
					value={config.git.sensitiveBranches}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.gitLookHint} label={texts.gitLook}>
				<SegmentedControl
					aria-label={texts.gitLook}
					onValueChange={(look) =>
						void updateConfig((current) => ({
							...current,
							git: { ...current.git, look },
						}))
					}
					options={LOOKS.map((value) => ({
						label: texts.gitLooks[value],
						value,
					}))}
					size='sm'
					value={config.git.look === 'compact' ? 'compact' : 'text'}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * Who is asked how to settle a conflict.
 *
 * @returns the settings of the conflicts
 */
export const ConflictSettings = () => {
	const { interface: texts } = useAppTexts();
	const config = useAtomValue(draftOf('git'));
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!config) return null;

	return (
		<SettingsGroup title={texts.groupConflicts}>
			<SettingsRow
				hint={texts.mergeProposalsHint}
				label={texts.mergeProposals}
			>
				<Switch
					checked={config.git.mergeProposals}
					onChange={(event) => {
						const mergeProposals = event.target.checked;

						void updateConfig((current) => ({
							...current,
							git: { ...current.git, mergeProposals },
						}));
					}}
				>
					{texts.mergeProposals}
				</Switch>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * The repositories git may run the programs of.
 *
 * @returns the settings of what is trusted
 */
export const TrustSettings = () => {
	const { interface: texts } = useAppTexts();
	const config = useAtomValue(draftOf('git'));
	const updateConfig = useSetAtom(updateDraftAtom);
	const trusted = usePages(config?.git.trustedRepositories ?? []);

	if (!config) return null;

	return (
		<SettingsGroup title={texts.groupTrust}>
			<SettingsRow hint={texts.trustedHint} label={texts.trusted}>
				{config.git.trustedRepositories.length === 0 ? (
					<span>{texts.trustedNone}</span>
				) : (
					<>
						<ul className={styles.trusted}>
							{trusted.items.map((path) => (
								<li key={path}>
									<code>{path}</code>
									<Button
										icon='close'
										iconOnly
										onClick={() =>
											void updateConfig((current) => ({
												...current,
												git: {
													...current.git,
													trustedRepositories:
														current.git.trustedRepositories.filter(
															(known) =>
																known !== path,
														),
												},
											}))
										}
										size='sm'
										variant='ghost'
									>
										{`${texts.trustedRemove}: ${path}`}
									</Button>
								</li>
							))}
						</ul>
						<ListPager {...trusted.paging} />
					</>
				)}
			</SettingsRow>
		</SettingsGroup>
	);
};
