import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { AnyIcon } from './AnyIcon.tsx';
import { ICONS } from './icon.registry.ts';
import more from './more-icons.json';

const drawn = () => screen.getByTestId('icon');
const shapes = () => drawn().innerHTML.match(/<\w+ /gu) ?? [];

describe(AnyIcon, () => {
	// hooks
	afterEach(cleanup);

	// tests
	test('draws one of the kit at once', () => {
		render(<AnyIcon data-testid='icon' name='star' usual='terminal' />);

		expect(drawn()).toHaveAttribute('data-icon', 'star');
		expect(shapes()).toHaveLength(ICONS.star.length);
	});

	test('draws one beyond the kit once they are read', async () => {
		render(<AnyIcon data-testid='icon' name='squirrel' usual='terminal' />);

		await waitFor(() =>
			expect(shapes()).toHaveLength(more.squirrel.length),
		);
		expect(drawn()).toHaveAttribute('data-icon', 'squirrel');
	});

	test('draws the usual one when nothing has that name', async () => {
		render(<AnyIcon data-testid='icon' name='toString' usual='bot' />);

		await waitFor(() =>
			expect(drawn()).toHaveAttribute('data-icon', 'bot'),
		);
	});

	test('holds no icon the kit already has', () => {
		expect(Object.keys(more).filter((name) => name in ICONS)).toStrictEqual(
			[],
		);
	});
});
