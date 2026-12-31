import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PaneClose, PaneCloser } from './PaneClose.tsx';

afterEach(cleanup);

describe('the button that closes what a pane shows', () => {
	// tests
	test('it is on the corner until a bar has it, and never twice', () => {
		const close = vi.fn();
		const shown = (hasBar: boolean) => (
			<PaneCloser hint='Close' onClose={close}>
				{hasBar && (
					<header>
						<PaneClose />
					</header>
				)}
			</PaneCloser>
		);
		const { rerender } = render(shown(false));

		fireEvent.click(screen.getByRole('button'));
		expect(close).toHaveBeenCalledTimes(1);

		rerender(shown(true));
		expect(screen.getByRole('banner')).toContainElement(
			screen.getByRole('button'),
		);

		rerender(shown(false));
		expect(screen.getAllByRole('button')).toHaveLength(1);
	});

	test('where something else closes the pane, a bar has none', () => {
		render(<PaneClose />);

		expect(screen.queryByRole('button')).toBeNull();
	});
});
