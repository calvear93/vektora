import { Field, FormDialog, Input, PasswordInput } from '#libs/ui-core';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type JdbcDriver, type JdbcSource } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { dbErrorLine, dbErrorOf } from '../engines.ts';
import { isArtifact, isSourceUrl } from './jdbc.model.ts';

/**
 * What a driver is called where it is downloaded from, and its class.
 *
 * @param props - driver dialog props
 *
 * @returns driver dialog
 */
export const DriverDialog = ({
	driver,
	onClose,
	onSave,
	usual,
}: {
	driver: JdbcDriver;
	onClose: () => void;
	onSave: (driver: JdbcDriver) => void;
	/** What it is called when nothing is said: only the ones that are known have it. */
	usual?: { artifact: string; name: string };
}) => {
	const { connection, jdbc: texts } = useAppTexts().data;
	const [now, setNow] = useState(driver);
	const [isTried, setTried] = useState(false);
	const artifact = now.artifact.trim();
	const wrong = {
		artifact:
			artifact && !isArtifact(artifact) ? texts.artifactWrong : undefined,
		name: usual || now.name.trim() ? undefined : connection.missing,
	};

	return (
		<FormDialog
			isDirty={now !== driver}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={async () => {
				setTried(true);
				await Promise.resolve();
				if (wrong.artifact ?? wrong.name)
					throw new Error(wrong.artifact ?? wrong.name);
				onSave({
					...now,
					artifact,
					class: now.class.trim(),
					name: usual ? '' : now.name.trim(),
				});
			}}
			open
			submitLabel={texts.accept}
			title={usual ? texts.editDriver(usual.name) : texts.addDriver}
		>
			{!usual && (
				<Field
					error={isTried ? wrong.name : undefined}
					label={connection.name}
					required
				>
					<Input
						onChange={({ target }) =>
							setNow({ ...now, name: target.value })
						}
						placeholder='Trino'
						value={now.name}
					/>
				</Field>
			)}
			<Field
				error={wrong.artifact}
				hint={texts.artifactHint}
				label={texts.artifact}
				optional
			>
				<Input
					onChange={({ target }) =>
						setNow({ ...now, artifact: target.value })
					}
					placeholder={usual?.artifact ?? 'io.trino:trino-jdbc'}
					spellCheck={false}
					value={now.artifact}
				/>
			</Field>
			<Field hint={texts.classHint} label={texts.class} optional>
				<Input
					onChange={({ target }) =>
						setNow({ ...now, class: target.value })
					}
					spellCheck={false}
					value={now.class}
				/>
			</Field>
		</FormDialog>
	);
};

/**
 * A repository drivers are downloaded from. Its password goes to the store of the system.
 *
 * @param props - source dialog props
 *
 * @returns source dialog
 */
export const SourceDialog = ({
	hadPassword,
	isNew,
	onClose,
	onSave,
	source,
}: {
	hadPassword: boolean;
	isNew: boolean;
	onClose: () => void;
	onSave: (source: JdbcSource) => void;
	source: JdbcSource;
}) => {
	const { connection, errors, jdbc: texts } = useAppTexts().data;
	const [now, setNow] = useState(source);
	const [password, setPassword] = useState<string>();
	const [isTried, setTried] = useState(false);
	const isGood = isSourceUrl(now.url);
	const isElsewhere =
		hadPassword && (now.url !== source.url || now.user !== source.user);

	return (
		<FormDialog
			isDirty={now !== source || password !== undefined}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={async () => {
				setTried(true);
				if (!isGood) throw new Error(texts.sourceWrong);

				const url = now.url.trim();
				const tidy = {
					...now,
					name: now.name.trim() || new URL(url).hostname,
					url,
					user: now.user.trim(),
				};

				if (password !== undefined)
					try {
						await ipc().data.jdbc.sourcePassword(tidy, password);
					} catch (error) {
						throw new Error(dbErrorLine(dbErrorOf(error), errors), {
							cause: error,
						});
					}
				onSave(tidy);
			}}
			open
			submitLabel={texts.accept}
			title={isNew ? texts.addSource : texts.editSource(source.name)}
		>
			<Field label={connection.name} optional>
				<Input
					onChange={({ target }) =>
						setNow({ ...now, name: target.value })
					}
					placeholder='Nexus'
					value={now.name}
				/>
			</Field>
			<Field
				error={isTried && !isGood ? texts.sourceWrong : undefined}
				hint={texts.sourceUrlHint}
				label={texts.sourceUrl}
				required
			>
				<Input
					onChange={({ target }) =>
						setNow({ ...now, url: target.value })
					}
					placeholder='https://nexus.example.com/repository/maven'
					spellCheck={false}
					value={now.url}
				/>
			</Field>
			<Field label={connection.user} optional>
				<Input
					autoComplete='off'
					onChange={({ target }) =>
						setNow({ ...now, user: target.value })
					}
					spellCheck={false}
					value={now.user}
				/>
			</Field>
			<Field
				hint={
					isElsewhere && password === undefined
						? connection.passwordAgain
						: hadPassword
							? connection.passwordKept
							: connection.passwordHint
				}
				label={connection.password}
				optional
			>
				<PasswordInput
					autoComplete='new-password'
					onChange={({ target }) => setPassword(target.value)}
					value={password ?? ''}
				/>
			</Field>
		</FormDialog>
	);
};
