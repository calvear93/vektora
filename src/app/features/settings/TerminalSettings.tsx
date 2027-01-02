import { errorWords } from '../../ipc/error-words.ts';
import {
	Button,
	NumberInput,
	SegmentedControl,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
	toast,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type PasteKept, type TerminalConfig } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { sizeText } from '../files/FileCard.tsx';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import {
	CURSOR_STYLES,
	cursorStyleOf,
} from '../terminal/terminal-alert.model.ts';
import { draftDefaultShellAtom, draftShellsAtom } from '../workspace/workspace.store.ts';

/** How much more than the system the wheel may move. */
const SCROLL_SPEEDS = [1, 2, 3, 5] as const;

/**
 * What is kept of the images pasted into terminals, with the way to drop them now
 * instead of waiting for the week they are kept.
 *
 * @returns the row
 */
const PastedImages = () => {
	const texts = useAppTexts().settings;
	const { locale } = useLocale();
	const [kept, setKept] = useState<PasteKept>();

	useEffect(() => {
		void ipc()
			.pasteKept()
			.then(setKept, () => undefined);
	}, []);

	return (
		<SettingsRow
			hint={
				kept
					? texts.pastedKept(kept.count, sizeText(kept.bytes, locale))
					: undefined
			}
			label={texts.pasted}
		>
			<Button
				disabled={!kept || kept.count === 0}
				onClick={() =>
					void ipc()
						.pasteClear()
						.then(setKept, (error: unknown) =>
							toast(errorWords(error), { tone: 'danger' }),
						)
				}
				size='sm'
				variant='outlined'
			>
				{texts.pastedClear}
			</Button>
		</SettingsRow>
	);
};

/** The settings of the terminals, and the way to change some of them. */
const useTerminalConfig = () => {
	const terminal = useAtomValue(draftOf('terminal'))?.terminal;
	const updateConfig = useSetAtom(updateDraftAtom);
	const setTerminal = (change: Partial<TerminalConfig>) =>
		void updateConfig((current) => ({
			...current,
			terminal: { ...current.terminal, ...change },
		}));

	return [terminal, setTerminal] as const;
};

/**
 * How terminals behave: how much they keep, and how they are drawn and scrolled.
 *
 * @returns the settings of how terminals behave
 */
export const TerminalSettings = () => {
	const texts = useAppTexts().settings;
	const [terminal, setTerminal] = useTerminalConfig();

	if (!terminal) return null;

	return (
		<SettingsGroup title={texts.groupBehavior}>
			<SettingsRow hint={texts.scrollbackHint} label={texts.scrollback}>
				<NumberInput
					max={100_000}
					min={0}
					// once it is meant: each key would cut the history to what is
					// typed so far
					onValueCommit={(scrollback) => setTerminal({ scrollback })}
					step={1000}
					unit={texts.scrollbackUnit}
					value={terminal.scrollback}
				/>
			</SettingsRow>
			<SettingsRow label={texts.scrollSpeed}>
				<SegmentedControl
					aria-label={texts.scrollSpeed}
					onValueChange={(speed) =>
						setTerminal({ scrollSpeed: Number(speed) })
					}
					options={SCROLL_SPEEDS.map((speed) => ({
						label: `×${speed}`,
						value: String(speed),
					}))}
					size='sm'
					value={String(terminal.scrollSpeed)}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.rendererHint} label={texts.renderer}>
				<SegmentedControl
					aria-label={texts.renderer}
					onValueChange={(renderer) => setTerminal({ renderer })}
					options={[
						{ label: texts.rendererWebgl, value: 'webgl' },
						{ label: texts.rendererDom, value: 'dom' },
					]}
					size='sm'
					value={terminal.renderer}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.readableColorsHint}
				label={texts.readableColors}
			>
				<Switch
					checked={terminal.readableColors}
					onChange={(event) =>
						setTerminal({
							readableColors: event.target.checked,
						})
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * What can be done with what a terminal shows.
 *
 * @returns the settings of the output
 */
export const OutputSettings = () => {
	const texts = useAppTexts().settings;
	const [terminal, setTerminal] = useTerminalConfig();

	if (!terminal) return null;

	return (
		<SettingsGroup title={texts.groupOutput}>
			<SettingsRow hint={texts.linkPathsHint} label={texts.linkPaths}>
				<Switch
					checked={terminal.linkPaths}
					onChange={(event) =>
						setTerminal({ linkPaths: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.linkOnClickHint} label={texts.linkOnClick}>
				<Switch
					checked={terminal.linkOnClick}
					onChange={(event) =>
						setTerminal({ linkOnClick: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.commandToolsHint}
				label={texts.commandTools}
			>
				<Switch
					checked={terminal.commandTools}
					onChange={(event) =>
						setTerminal({ commandTools: event.target.checked })
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * What goes in and out of a terminal, and how the field of Claude is written in.
 *
 * @returns the settings of copying and pasting
 */
export const ClipboardSettings = () => {
	const texts = useAppTexts().settings;
	const [terminal, setTerminal] = useTerminalConfig();

	if (!terminal) return null;

	return (
		<SettingsGroup title={texts.groupClipboard}>
			<SettingsRow
				hint={texts.copyOnSelectHint}
				label={texts.copyOnSelect}
			>
				<Switch
					checked={terminal.copyOnSelect}
					onChange={(event) =>
						setTerminal({ copyOnSelect: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.pasteImagesHint} label={texts.pasteImages}>
				<Switch
					checked={terminal.pasteImages}
					onChange={(event) =>
						setTerminal({ pasteImages: event.target.checked })
					}
				/>
			</SettingsRow>
			<PastedImages />
			<SettingsRow
				hint={texts.programCopiesHint}
				label={texts.programCopies}
			>
				<Switch
					checked={terminal.programCopies}
					onChange={(event) =>
						setTerminal({ programCopies: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.claudeFieldHint} label={texts.claudeField}>
				<Switch
					checked={terminal.claudeField}
					onChange={(event) =>
						setTerminal({ claudeField: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.claudeOffersHint}
				label={texts.claudeOffers}
			>
				<Switch
					checked={terminal.claudeOffers}
					onChange={(event) =>
						setTerminal({ claudeOffers: event.target.checked })
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * The cursor of the terminals.
 *
 * @returns the settings of the cursor
 */
export const CursorSettings = () => {
	const texts = useAppTexts().settings;
	const [terminal, setTerminal] = useTerminalConfig();

	if (!terminal) return null;

	return (
		<SettingsGroup title={texts.groupCursor}>
			<SettingsRow label={texts.cursorStyle}>
				<SegmentedControl
					aria-label={texts.cursorStyle}
					onValueChange={(cursorStyle) =>
						setTerminal({ cursorStyle })
					}
					options={CURSOR_STYLES.map((style) => ({
						label: texts.cursorStyles[style],
						value: style,
					}))}
					size='sm'
					value={cursorStyleOf(terminal.cursorStyle)}
				/>
			</SettingsRow>
			<SettingsRow label={texts.cursorBlink}>
				<Switch
					checked={terminal.cursorBlink}
					onChange={(event) =>
						setTerminal({ cursorBlink: event.target.checked })
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * The shell of a new terminal, and what is asked of it.
 *
 * @returns the settings of the shell
 */
export const ShellSettings = () => {
	const texts = useAppTexts().settings;
	const shells = useAtomValue(draftShellsAtom);
	const defaultShell = useAtomValue(draftDefaultShellAtom);
	const [terminal, setTerminal] = useTerminalConfig();

	if (!terminal) return null;

	return (
		<SettingsGroup title={texts.groupShell}>
			<SettingsRow
				hint={texts.defaultShellHint}
				label={texts.defaultShell}
			>
				<Select
					onChange={(event) =>
						setTerminal({ defaultShell: event.target.value })
					}
					options={shells.map(({ id, label }) => ({
						label,
						value: id,
					}))}
					value={defaultShell?.id ?? ''}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.shellIntegrationHint}
				label={texts.shellIntegration}
			>
				<Switch
					checked={terminal.shellIntegration}
					onChange={(event) =>
						setTerminal({
							shellIntegration: event.target.checked,
						})
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
