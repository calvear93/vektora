import {
	Button,
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
} from '#libs/ui-core';
import { useSetAtom, useStore } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	DEFAULT_LAYOUT,
	type Layout,
	moveView,
	readLayout,
	sideOf,
	VIEW_IDS,
} from '../../layout/layout.model.ts';
import { resetLayoutAtom } from '../../layout/layout.store.ts';
import { configAtom, onSettledAtom } from '../../store/config.store.ts';
import { isSame } from '../../store/config-draft.model.ts';
import { useWindowConfig } from './window-config.hook.ts';

/**
 * Which bar each view is on.
 *
 * @returns the settings of the bars
 */
export const BarsSettings = () => {
	const { layout: bars } = useAppTexts();
	const [window, setWindow] = useWindowConfig();
	const store = useStore();
	const resetLayout = useSetAtom(resetLayoutAtom);
	const onSettled = useSetAtom(onSettledAtom);
	const layout = readLayout(window?.layout);
	const setLayout = (next: Layout) => setWindow({ layout: next });
	const reset = () => {
		setLayout(DEFAULT_LAYOUT);
		// the size of the bars and the tabs that are in them go back once it is applied
		void onSettled(async () => {
			const applied = store.get(configAtom)?.window.layout;

			if (isSame(readLayout(applied), DEFAULT_LAYOUT)) await resetLayout();
		});
	};

	return (
		<SettingsGroup title={bars.group}>
			{VIEW_IDS.map((view) => (
				<SettingsRow key={view} label={bars.views[view]}>
					<SegmentedControl
						aria-label={bars.views[view]}
						onValueChange={(side) =>
							setLayout(moveView(layout, view, side))
						}
						options={[
							{ label: bars.sides.left, value: 'left' },
							{ label: bars.sides.bottom, value: 'bottom' },
							{ label: bars.sides.right, value: 'right' },
						]}
						size='sm'
						value={sideOf(layout, view)}
					/>
				</SettingsRow>
			))}
			<SettingsRow hint={bars.hint} label={bars.reset}>
				<Button
					icon='refresh'
					onClick={reset}
					size='sm'
					variant='outlined'
				>
					{bars.reset}
				</Button>
			</SettingsRow>
		</SettingsGroup>
	);
};
