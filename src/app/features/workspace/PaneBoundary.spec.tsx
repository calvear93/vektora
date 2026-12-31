import { UiProvider } from '#libs/ui-core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { PaneBoundary } from './PaneBoundary.tsx';

afterEach(cleanup);

const Leaves = () => {
	useEffect(
		() => () => {
			throw new Error('it was not there');
		},
		[],
	);

	return <p>first</p>;
};

test('what fails as it goes away is said in its place, and it can be shown again', () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});

	const shown = (hasFirst: boolean) => (
		<UiProvider>
			<p>beside</p>
			<PaneBoundary>{hasFirst ? <Leaves /> : <p>second</p>}</PaneBoundary>
		</UiProvider>
	);
	const { rerender } = render(shown(true));

	rerender(shown(false));

	expect(screen.getByRole('alert').textContent).toContain('it was not there');
	expect(screen.getByText('beside')).toBeTruthy();

	fireEvent.click(screen.getByRole('button'));

	expect(screen.getByText('second')).toBeTruthy();
	expect(screen.queryByRole('alert')).toBeNull();
});
