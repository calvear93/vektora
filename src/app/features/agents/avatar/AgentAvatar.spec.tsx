import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { AgentAvatar } from './AgentAvatar.tsx';
import { type AvatarMood, type Figure, FIGURES } from './avatar.model.ts';

const MOODS: readonly AvatarMood[] = [
	'starting',
	'working',
	'waiting',
	'idle',
	'running',
	'ended',
	'error',
];

describe(AgentAvatar, () => {
	// hooks
	afterEach(cleanup);

	// tests
	test.each(FIGURES.flatMap((figure) => MOODS.map((mood) => [figure, mood])))(
		'draws the %s when %s',
		(figure, mood) => {
			render(
				<AgentAvatar
					figure={figure as Figure}
					label='Reviews'
					mood={mood as AvatarMood}
				/>,
			);

			const avatar = screen.getByRole('img', { name: 'Reviews' });

			expect(avatar).toHaveAttribute('data-figure', figure);
			expect(avatar).toHaveAttribute('data-mood', mood);
			expect(avatar).toHaveAttribute('viewBox', '0 0 64 64');
		},
	);

	test('a figure that does not exist is drawn as the general one', () => {
		render(
			<AgentAvatar
				figure={'surgeon' as Figure}
				label='Reviews'
				mood='idle'
			/>,
		);

		expect(screen.getByRole('img')).toHaveAttribute(
			'data-figure',
			'general',
		);
	});

	test('says its agent in words when it has a label', () => {
		render(
			<AgentAvatar
				figure='reviewer'
				label='Reviews: needs you'
				mood='waiting'
			/>,
		);

		expect(
			screen.getByRole('img', { name: 'Reviews: needs you' }),
		).not.toHaveAttribute('aria-hidden');
	});

	test('only decorates without a label', () => {
		render(
			<AgentAvatar data-testid='avatar' figure='explorer' mood='idle' />,
		);

		const avatar = screen.getByTestId('avatar');

		expect(avatar).toHaveAttribute('aria-hidden', 'true');
		expect(avatar).not.toHaveAttribute('role');
		expect(screen.queryByRole('img')).not.toBeInTheDocument();
	});

	test('shows the gesture of a working agent', () => {
		render(
			<AgentAvatar
				data-testid='avatar'
				figure='developer'
				gesture='write'
				mood='working'
			/>,
		);

		expect(screen.getByTestId('avatar')).toHaveAttribute(
			'data-gesture',
			'write',
		);
	});

	test('a gesture is of a working agent only', () => {
		render(
			<AgentAvatar
				data-testid='avatar'
				figure='developer'
				gesture='write'
				mood='waiting'
			/>,
		);

		expect(screen.getByTestId('avatar')).not.toHaveAttribute(
			'data-gesture',
		);
	});

	test('takes the size and the class it is given', () => {
		const { rerender } = render(
			<AgentAvatar data-testid='avatar' figure='tester' mood='running' />,
		);
		const avatar = screen.getByTestId('avatar');

		expect(avatar).toHaveAttribute('width', '32');

		rerender(
			<AgentAvatar
				className='extra'
				data-testid='avatar'
				figure='tester'
				mood='running'
				size={56}
			/>,
		);

		expect(avatar).toHaveAttribute('width', '56');
		expect(avatar).toHaveAttribute('height', '56');
		expect(avatar).toHaveClass('extra');
	});
});
