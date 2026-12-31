import { Field, Input, SegmentedControl } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { isHere } from '../engines.ts';
import { certificatesOf, type PartProps } from './connection.model.ts';
import { FilePath } from './FilePath.tsx';
import styles from './ConnectionDialog.module.css';

/**
 * How the way to the server is protected, and which certificates are trusted.
 *
 * @param props - the connection, and what changes it
 *
 * @returns safety fields
 */
export const SafetyFields = ({ change, connection }: PartProps) => {
	const texts = useAppTexts().data.connection;
	const has = certificatesOf(connection);

	return (
		<>
			<Field
				className={styles.all}
				hint={
					connection.tls === 'off' && !isHere(connection.host)
						? texts.tlsOffHint
						: texts.tlsHints[connection.tls]
				}
				label={texts.tls}
			>
				{() => (
					<SegmentedControl
						aria-label={texts.tls}
						onValueChange={(tls) => change({ tls })}
						options={(['verify', 'insecure', 'off'] as const).map(
							(mode) => ({
								label: texts.tlsModes[mode],
								value: mode,
							}),
						)}
						value={connection.tls}
					/>
				)}
			</Field>
			{connection.tls === 'verify' && (
				<>
					<Field
						hint={texts.caFileHint}
						id='connection-caFile'
						label={texts.caFile}
						optional
					>
						{(control) => (
							<FilePath
								{...control}
								name='caFile'
								onPath={(caFile) => change({ caFile })}
								path={connection.caFile}
								placeholder={String.raw`C:\certs\ca.pem`}
							/>
						)}
					</Field>
					{has.name && (
						<Field
							hint={texts.tlsNameHint}
							label={texts.tlsName}
							optional
						>
							<Input
								name='tlsName'
								onChange={(event) =>
									change({ tlsName: event.target.value })
								}
								placeholder={connection.host}
								spellCheck={false}
								value={connection.tlsName}
							/>
						</Field>
					)}
					{has.client && (
						<Field
							hint={has.key ? undefined : texts.clientBothHint}
							label={texts.clientCert}
							optional
						>
							{(control) => (
								<FilePath
									{...control}
									name='clientCert'
									onPath={(clientCert) =>
										change({ clientCert })
									}
									path={connection.clientCert}
								/>
							)}
						</Field>
					)}
					{has.key && (
						<Field label={texts.clientKey} optional>
							{(control) => (
								<FilePath
									{...control}
									name='clientKey'
									onPath={(clientKey) =>
										change({ clientKey })
									}
									path={connection.clientKey}
								/>
							)}
						</Field>
					)}
				</>
			)}
		</>
	);
};
