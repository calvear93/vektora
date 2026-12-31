import { PALETTE } from './tab-color.model.ts';

/** Two colours this near on the wheel are taken for one another side by side. */
const NEAR = 3;

const apart = (one: number, other: number) => {
	const steps = Math.abs(one - other);

	return Math.min(steps, PALETTE.length - steps);
};

/**
 * A colour for each of some tabs, by chance: none comes twice until all have come, and
 * two that are next to each other are not alike.
 *
 * @param count - how many are wanted
 * @param random - gives a number from 0 to 1
 *
 * @returns the colours, in order
 */
export const mixColors = (
	count: number,
	random: () => number = Math.random,
) => {
	const all = PALETTE.map((_, place) => place);
	const chosen: number[] = [];
	let left = [...all];

	while (chosen.length < count) {
		if (left.length === 0) left = [...all];

		const last = chosen.at(-1);
		const distance = (place: number) =>
			last === undefined ? NEAR : apart(place, last);
		const most = Math.max(...left.map(distance));
		// at the end only near ones may be left: the farthest of them then
		const fit = left.filter(
			(place) => distance(place) >= Math.min(NEAR, most),
		);
		const next = fit[Math.floor(random() * fit.length)]!;

		chosen.push(next);
		left = left.filter((place) => place !== next);
	}

	return chosen.map((place) => PALETTE[place]!);
};
