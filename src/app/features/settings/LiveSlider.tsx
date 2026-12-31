import { Slider, type SliderSingleProps } from '#libs/ui-core';
import { useEffect, useRef, useState } from 'react';

/** The least between two changes of the app while it is dragged, in milliseconds. */
export const STEP = 90;

export type LiveSliderProps = Omit<
	SliderSingleProps,
	'defaultValue' | 'onValueChange' | 'value'
> & {
	onValueChange: (value: number) => void;
	value: number;
};

/**
 * A slider of something the whole app is drawn with. Its handle follows the pointer, and
 * the app follows a few times a second: a change there has every element of the page
 * styled again, which at each step would leave the handle behind.
 *
 * @param props - slider props
 *
 * @returns live slider
 */
export const LiveSlider = ({
	onValueChange,
	value,
	...props
}: LiveSliderProps) => {
	const [held, setHeld] = useState<number>();
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const next = useRef<number>(undefined);
	const change = useRef(onValueChange);

	useEffect(() => {
		change.current = onValueChange;
	}, [onValueChange]);

	// closed while it is dragged: the last place is not lost
	useEffect(
		() => () => {
			clearTimeout(timer.current);
			if (next.current !== undefined) change.current(next.current);
		},
		[],
	);

	const tell = () => {
		const told = next.current;

		next.current = undefined;
		timer.current = undefined;
		// it stopped: it shows what the settings hold again
		if (told === undefined) return setHeld(undefined);

		change.current(told);
		timer.current = setTimeout(tell, STEP);
	};

	return (
		<Slider
			{...props}
			onValueChange={(now) => {
				setHeld(now);
				next.current = now;
				if (timer.current === undefined) tell();
			}}
			value={held ?? value}
		/>
	);
};
