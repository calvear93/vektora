import { Field, FormDialog, Progress, Select } from '#libs/ui-core';
import { useCallback, useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type JdbcConfig,
	type JdbcDriverInfo,
	type JdbcState,
	type JdbcStep,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { dbErrorLine, dbErrorOf } from '../engines.ts';
import styles from './Jdbc.module.css';

const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

/** How much of a file came. */
const Coming = ({ step }: { step: JdbcStep | undefined }) => {
	const texts = useAppTexts().data.jdbc;

	return (
		step && (
			<Progress
				label={
					step.total
						? texts.coming(
								megabytes(step.done),
								megabytes(step.total),
							)
						: texts.asking
				}
				max={step.total || undefined}
				value={step.total ? step.done : undefined}
			/>
		)
	);
};

/** Has what goes wrong told in the words of the person. */
const useTold = () => {
	const { errors } = useAppTexts().data;

	return useCallback(
		async <T,>(work: Promise<T>) => {
			try {
				return await work;
			} catch (error) {
				throw new Error(dbErrorLine(dbErrorOf(error), errors), {
					cause: error,
				});
			}
		},
		[errors],
	);
};

/**
 * Chooses the version of a driver, and brings it when it is not here.
 *
 * @param props - version dialog props
 *
 * @returns version dialog
 */
export const VersionDialog = ({
	config,
	driver,
	onClose,
	onChosen,
	version: asked,
}: {
	config: JdbcConfig;
	driver: JdbcDriverInfo;
	/** The version that is here from now on, with what there is. */
	onChosen: (version: string, state?: JdbcState) => void;
	onClose: () => void;
	/** The one that is wanted, when a connection says it. */
	version?: string;
}) => {
	const texts = useAppTexts().data.jdbc;
	const told = useTold();
	const [versions, setVersions] = useState<readonly string[]>();
	const [error, setError] = useState<unknown>();
	const [version, setVersion] = useState(asked || driver.version);
	const [step, setStep] = useState<JdbcStep>();
	const [turn, setTurn] = useState(0);
	const isHere = driver.here.includes(version);

	useEffect(() => {
		let isWanted = true;
		const offer = (all: readonly string[]) => {
			if (!isWanted) return;

			setVersions(all);
			setVersion((now) => (all.includes(now) ? now : (all[0] ?? '')));
		};

		told(ipc().data.jdbc.versions(config, driver.id))
			// one that is here and is no longer offered can still be used
			.then((found) => offer([...new Set([...found, ...driver.here])]))
			.catch((error: unknown) => {
				// with no way to the source, the ones that are here can be chosen
				if (driver.here.length > 0) offer(driver.here);
				else if (isWanted) setError(error);
			});

		return () => {
			isWanted = false;
		};
	}, [config, driver, told, turn]);

	return (
		<FormDialog
			description={driver.artifact}
			load={{
				error,
				isLoading: !versions && !error,
				onRetry: () => {
					setError(undefined);
					setTurn((before) => before + 1);
				},
			}}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={async () => {
				if (isHere) return onChosen(version);

				setStep({ done: 0, total: 0 });
				try {
					onChosen(
						version,
						await told(
							ipc().data.jdbc.download(
								config,
								driver.id,
								version,
								setStep,
							),
						),
					);
				} finally {
					setStep(undefined);
				}
			}}
			open
			submitLabel={isHere ? texts.use : texts.download}
			title={texts.versionTitle(driver.name)}
		>
			<Field hint={texts.versionHint} label={texts.version}>
				<Select
					disabled={step !== undefined}
					onChange={(event) => setVersion(event.target.value)}
					options={(versions ?? []).map((one) => ({
						label: driver.here.includes(one)
							? texts.downloaded(one)
							: one,
						value: one,
					}))}
					value={version}
				/>
			</Field>
			<Coming step={step} />
		</FormDialog>
	);
};

/**
 * Brings a Java that only this app uses.
 *
 * @param props - java dialog props
 *
 * @returns java dialog
 */
export const JavaDialog = ({
	config,
	onClose,
	onDone,
}: {
	config: JdbcConfig;
	onClose: () => void;
	onDone: (state: JdbcState) => void;
}) => {
	const texts = useAppTexts().data.jdbc;
	const told = useTold();
	const [step, setStep] = useState<JdbcStep>();

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={async () => {
				setStep({ done: 0, total: 0 });
				try {
					onDone(await told(ipc().data.jdbc.java(config, setStep)));
				} finally {
					setStep(undefined);
				}
			}}
			open
			submitLabel={texts.download}
			title={texts.javaTitle}
		>
			<p className={styles.plain}>{texts.javaMessage}</p>
			<Coming step={step} />
		</FormDialog>
	);
};
