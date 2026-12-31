import { Button, Icon, toast, useLocale } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { durationParts } from '../../../layout/status-bar/status.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { getSession } from '../terminal.registry.ts';
import { type RanCommand } from './commands.reader.ts';
import { openOutputAtom } from './output.store.ts';
import { usePointerLook } from './pointer-look.hook.ts';
import { type Readable, readableOf } from './tables.model.ts';
import styles from './OutputCorner.module.css';

/** The most that is read to tell whether it is a table: past it, it is opened as text. */
const READ = 2_000_000;

interface Corner {
	command: RanCommand;
	hasOutput: boolean;
	height: number;
	top: number;
	/** Where its bar begins, when its first row went out of the screen. */
	barTop: number;
	readable?: Readable;
}

/**
 * What can be done with a command that ended, over its corner while the pointer is on it
 * or on what it wrote: how it went, copying what it wrote, seeing it as what it is (a
 * table, a JSON, a text) and running it again.
 *
 * @param props - the terminal
 *
 * @returns output corner; nothing with the pointer elsewhere
 */
export const OutputCorner = ({ paneId }: { paneId: string }) => {
	const all = useAppTexts();
	const texts = all.terminal.output;
	const { locale } = useLocale();
	const isOn = useAtomValue(configOf('terminal'))?.terminal.commandTools;
	const openOutput = useSetAtom(openOutputAtom);
	const anchor = useRef<HTMLSpanElement>(null);
	const buttons = useRef<HTMLDivElement>(null);
	const [corner, setCorner] = useState<Corner>();

	usePointerLook({
		anchor,
		buttons,
		isOn: isOn !== false,
		leave: () => setCorner(undefined),
		look: (frame, _x, y) => {
			const session = getSession(paneId);
			const screen = session?.place();
			const seen = screen && session?.commandAt(y);

			if (!session || !screen || !seen) return setCorner(undefined);

			const { command, first, last } = seen;
			const box = frame.getBoundingClientRect();
			const top = screen.top - box.top;
			const isSame =
				corner?.command.first === command.first &&
				corner.command.last === command.last &&
				corner.command.command === command.command;
			const text = isSame ? '' : session.outputOf(command);
			const next: Corner = {
				barTop: top + first * screen.rowHeight,
				command,
				height: (last - first + 1) * screen.rowHeight,
				top: Math.max(2, top + first * screen.rowHeight - 4),
				...(isSame
					? { hasOutput: corner.hasOutput, readable: corner.readable }
					: {
							hasOutput: text !== '',
							readable:
								text.length < READ
									? readableOf(text)
									: undefined,
						}),
			};

			if (
				!isSame ||
				corner.top !== next.top ||
				corner.barTop !== next.barTop ||
				corner.height !== next.height
			)
				setCorner(next);
		},
	});

	const actions = () => {
		if (!corner) return null;

		const { command, hasOutput, readable } = corner;
		const hasFailed = Boolean(command.code);
		const took = durationParts(command.elapsed)
			.map(({ unit, value }) =>
				new Intl.NumberFormat(locale, {
					style: 'unit',
					unit,
					unitDisplay: 'narrow',
				}).format(value),
			)
			.join(' ');
		const kind = readable
			? texts.openAs[readable.extension]
			: texts.openText;
		const copy = async () => {
			const text = getSession(paneId)?.outputOf(command) ?? '';

			try {
				await navigator.clipboard.writeText(text);
				toast(texts.copied, { tone: 'success' });
			} catch {
				toast(all.drafts.notCopied, { tone: 'danger' });
			}
		};
		const repeat = () => {
			const session = getSession(paneId);

			if (!command.command || !session) return;
			if (!session.runAgain(command.command))
				toast(texts.busy, { tone: 'warning' });
			session.focus();
			setCorner(undefined);
		};

		return (
			<>
				<div
					aria-hidden
					className={styles.bar}
					data-failed={hasFailed || undefined}
					style={{
						blockSize: corner.height,
						insetBlockStart: corner.barTop,
					}}
				/>
				<div
					className={styles.corner}
					data-output-corner
					// the keyboard stays with the terminal
					onPointerDown={(event) => event.preventDefault()}
					ref={buttons}
					style={{ insetBlockStart: corner.top }}
				>
					<span
						className={styles.how}
						data-failed={hasFailed || undefined}
						title={
							hasFailed
								? all.status.commandFailed(
										command.code ?? 0,
										took,
									)
								: all.status.commandDone(took)
						}
					>
						{command.code !== undefined && (
							<Icon
								name={hasFailed ? 'close' : 'check'}
								size='sm'
							/>
						)}
						{hasFailed ? `${command.code} · ${took}` : took}
					</span>
					{hasOutput && (
						<>
							<Button
								icon='copy'
								iconOnly
								onClick={() => void copy()}
								size='sm'
								title={texts.copy}
								variant='ghost'
							>
								{texts.copy}
							</Button>
							<Button
								icon={
									readable
										? (
												{
													csv: 'table',
													json: 'braces',
												} as const
											)[readable.extension]
										: 'file-text'
								}
								iconOnly
								onClick={() =>
									openOutput({
										command: command.command,
										name: texts.name,
										readable,
										text:
											getSession(paneId)?.outputOf(
												command,
											) ?? '',
									})
								}
								size='sm'
								title={kind}
								variant='ghost'
							>
								{kind}
							</Button>
						</>
					)}
					{command.command && (
						<Button
							icon='refresh'
							iconOnly
							onClick={repeat}
							size='sm'
							title={texts.repeat(command.command)}
							variant='ghost'
						>
							{texts.repeatShort}
						</Button>
					)}
				</div>
			</>
		);
	};

	return (
		<>
			<span hidden ref={anchor} />
			{actions()}
		</>
	);
};
