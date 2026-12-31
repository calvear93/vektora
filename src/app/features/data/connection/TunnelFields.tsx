import { Field, Input, NumberInput, Switch } from '#libs/ui-core';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { type PartProps } from './connection.model.ts';
import styles from './ConnectionDialog.module.css';

const MACHINES = 'connection-ssh-machines';

/**
 * The way by another machine, which the `ssh` of the system opens.
 *
 * @param props - the connection, and what changes it
 *
 * @returns tunnel fields
 */
export const TunnelFields = ({ change, connection }: PartProps) => {
	const texts = useAppTexts().data.connection;
	const [isOn, setOn] = useState(connection.sshHost !== '');
	const [machines, setMachines] = useState<readonly string[]>([]);

	useEffect(() => {
		let isWanted = true;

		ipc()
			.data.sshHosts()
			.then((found) => {
				if (isWanted) setMachines(found);
			})
			// none is offered: it can still be written
			.catch(() => undefined);

		return () => {
			isWanted = false;
		};
	}, []);

	return (
		<>
			<div className={styles.all}>
				<Switch
					checked={isOn}
					description={texts.tunnelHint}
					onChange={(event) => {
						setOn(event.target.checked);
						// with no machine there is no tunnel
						change({
							sshHost: event.target.checked
								? (machines[0] ?? '')
								: '',
						});
					}}
				>
					{texts.tunnel}
				</Switch>
			</div>
			{isOn && (
				<>
					<Field
						hint={texts.sshHostHint}
						id='connection-sshHost'
						label={texts.sshHost}
					>
						<Input
							list={MACHINES}
							name='sshHost'
							onChange={(event) =>
								change({ sshHost: event.target.value })
							}
							placeholder='user@bastion'
							spellCheck={false}
							value={connection.sshHost}
						/>
					</Field>
					<datalist id={MACHINES}>
						{machines.map((machine) => (
							<option key={machine} value={machine} />
						))}
					</datalist>
					<Field label={texts.sshPort} optional>
						<NumberInput
							max={65_535}
							min={0}
							onValueChange={(port) =>
								change({ sshPort: port ?? 0 })
							}
							placeholder={texts.automatic}
							value={connection.sshPort || null}
						/>
					</Field>
					<p className={styles.note}>{texts.tunnelKeys}</p>
				</>
			)}
		</>
	);
};
