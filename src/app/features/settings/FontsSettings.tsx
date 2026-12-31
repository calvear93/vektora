import {
	Button,
	Input,
	NumberInput,
	SearchSelect,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
	toast,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type TerminalConfig } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { draftConfigAtom, updateDraftAtom } from '../../store/config.store.ts';
import { shortcutLabel } from '../shortcuts/keybindings.ts';
import {
	clampContentZoom,
	CONTENT_ZOOM,
	clampZoom,
	INTERFACE_ZOOM,
} from '../workspace/zoom.model.ts';
import { useInstalledFonts } from './fonts.hook.ts';
import {
	primaryFont,
	terminalFontOptions,
	withPrimaryFont,
} from './fonts.model.ts';

/** The weights a font can be drawn in. */
const WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];

/**
 * The font settings: the text of terminals (font, size, weights, ligatures) or the font
 * and the size of the interface.
 *
 * @param props - fonts settings props
 * @param props.of - whose they are
 *
 * @returns the options of the category
 */
export const FontsSettings = ({ of }: { of: 'interface' | 'terminal' }) => {
	const texts = useAppTexts().fonts;
	const config = useAtomValue(draftConfigAtom);
	const updateConfig = useSetAtom(updateDraftAtom);
	const fonts = useInstalledFonts();

	if (!config) return null;

	const { terminal, window } = config;
	const setTerminal = (change: Partial<TerminalConfig>) =>
		void updateConfig((current) => ({
			...current,
			terminal: { ...current.terminal, ...change },
		}));
	const setWindow = (change: Partial<typeof window>) =>
		void updateConfig((current) => ({
			...current,
			window: { ...current.window, ...change },
		}));
	const keys = config.keybindings;
	// the font of VS Code, its size and its ligatures, for the terminals here
	const takeVscodeFonts = async () => {
		const found = await ipc()
			.vscodeFonts()
			.catch(() => null);

		if (!found) {
			toast(texts.vscodeMissing, { tone: 'danger' });

			return;
		}

		setTerminal({
			fontFamily: found.fontFamily,
			fontLigatures: found.fontLigatures,
			...(found.fontSize !== null && { fontSize: found.fontSize }),
		});
	};
	const weights = [
		{ label: texts.weightNormal, value: 'normal' },
		{ label: texts.weightBold, value: 'bold' },
		...WEIGHTS.map((value) => ({ label: value, value })),
	];

	if (of === 'interface')
		return (
			<SettingsGroup title={texts.groupInterface}>
				<SettingsRow
					hint={texts.interfaceFontHint}
					label={texts.interfaceFont}
				>
					<SearchSelect
						aria-label={texts.interfaceFont}
						clearable
						onValueChange={(fontFamily) =>
							setWindow({ fontFamily })
						}
						options={fonts.map(({ name }) => ({
							label: name,
							value: name,
						}))}
						placeholder={texts.interfaceFontDefault}
						value={window.fontFamily}
					/>
				</SettingsRow>
				<SettingsRow
					hint={texts.contentZoomHint(
						shortcutLabel(keys.zoomIn) ?? '',
						shortcutLabel(keys.zoomOut) ?? '',
					)}
					label={texts.contentZoom}
				>
					<NumberInput
						aria-label={texts.contentZoom}
						max={CONTENT_ZOOM.max * 100}
						min={CONTENT_ZOOM.min * 100}
						onValueChange={(percent) => {
							if (percent !== null)
								setWindow({
									contentZoom: clampContentZoom(
										percent / 100,
									),
								});
						}}
						step={10}
						stepper
						unit='%'
						value={Math.round((window.contentZoom ?? 1) * 100)}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.zoomHint} label={texts.zoom}>
					<NumberInput
						aria-label={texts.zoom}
						max={INTERFACE_ZOOM.max * 100}
						min={INTERFACE_ZOOM.min * 100}
						onValueChange={(percent) => {
							if (percent !== null)
								setWindow({ zoom: clampZoom(percent / 100) });
						}}
						step={10}
						stepper
						unit='%'
						value={Math.round(window.zoom * 100)}
					/>
				</SettingsRow>
			</SettingsGroup>
		);

	return (
		<SettingsGroup title={texts.groupTerminal}>
			<SettingsRow hint={texts.fontHint} label={texts.font}>
				<SearchSelect
					aria-label={texts.font}
					onValueChange={(name) => {
						if (name)
							setTerminal({
								fontFamily: withPrimaryFont(
									terminal.fontFamily,
									name,
								),
							});
					}}
					options={terminalFontOptions(fonts, {
						monospace: texts.monospace,
						other: texts.otherFonts,
					})}
					placeholder={primaryFont(terminal.fontFamily)}
					value={primaryFont(terminal.fontFamily)}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.fontListHint} label={texts.fontList}>
				<Input
					aria-label={texts.fontList}
					// saved when the person leaves the field, not on every letter
					defaultValue={terminal.fontFamily}
					key={terminal.fontFamily}
					onBlur={(event) => {
						const fontFamily = event.target.value.trim();

						if (fontFamily && fontFamily !== terminal.fontFamily)
							setTerminal({ fontFamily });
					}}
					spellCheck={false}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.useVscodeHint} label={texts.useVscode}>
				<Button
					onClick={() => void takeVscodeFonts()}
					variant='outlined'
				>
					{texts.useVscode}
				</Button>
			</SettingsRow>
			<SettingsRow label={texts.fontSize}>
				<NumberInput
					aria-label={texts.fontSize}
					max={32}
					min={8}
					onValueChange={(fontSize) => {
						if (fontSize !== null) setTerminal({ fontSize });
					}}
					stepper
					unit='px'
					value={terminal.fontSize}
				/>
			</SettingsRow>
			<SettingsRow label={texts.fontWeight}>
				<Select
					aria-label={texts.fontWeight}
					onChange={(event) =>
						setTerminal({ fontWeight: event.target.value })
					}
					options={weights}
					value={terminal.fontWeight}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.fontWeightBoldHint}
				label={texts.fontWeightBold}
			>
				<Select
					aria-label={texts.fontWeightBold}
					onChange={(event) =>
						setTerminal({ fontWeightBold: event.target.value })
					}
					options={weights}
					value={terminal.fontWeightBold}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.ligaturesHint} label={texts.ligatures}>
				<Switch
					aria-label={texts.ligatures}
					checked={terminal.fontLigatures}
					onChange={(event) =>
						setTerminal({ fontLigatures: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow label={texts.lineHeight}>
				<NumberInput
					aria-label={texts.lineHeight}
					decimals={2}
					max={2}
					min={1}
					onValueChange={(lineHeight) => {
						if (lineHeight !== null) setTerminal({ lineHeight });
					}}
					step={0.05}
					stepper
					value={terminal.lineHeight}
				/>
			</SettingsRow>
			<SettingsRow label={texts.letterSpacing}>
				<NumberInput
					aria-label={texts.letterSpacing}
					decimals={1}
					max={8}
					min={-2}
					onValueChange={(letterSpacing) => {
						if (letterSpacing !== null)
							setTerminal({ letterSpacing });
					}}
					step={0.5}
					stepper
					unit='px'
					value={terminal.letterSpacing}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
