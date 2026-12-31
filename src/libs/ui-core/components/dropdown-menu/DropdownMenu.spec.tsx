import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	DropdownMenu,
	DropdownMenuGroup,
	DropdownMenuItem,
	type DropdownMenuProps,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSwitch,
} from './DropdownMenu.tsx';

const renderMenu = (props: Partial<DropdownMenuProps> = {}) => {
	const handlers = { edit: vi.fn(), remove: vi.fn() };

	render(
		<>
			<DropdownMenu label='Acciones' {...props}>
				<DropdownMenuItem icon='edit' onSelect={handlers.edit}>
					Editar
				</DropdownMenuItem>
				<DropdownMenuItem disabled onSelect={handlers.edit}>
					Duplicar
				</DropdownMenuItem>
				<DropdownMenuItem download href='/orders/42.pdf'>
					Descargar
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuGroup label='Zona de riesgo'>
					<DropdownMenuItem onSelect={handlers.remove} tone='danger'>
						Quitar acceso
					</DropdownMenuItem>
				</DropdownMenuGroup>
			</DropdownMenu>
			<button type='button'>Fuera</button>
		</>,
	);

	return handlers;
};

/** A menu with a submenu, a submenu inside it, and a disabled one. */
const renderSubmenus = () => {
	const handlers = { edit: vi.fn(), link: vi.fn(), mail: vi.fn() };

	render(
		<DropdownMenu label='Acciones'>
			<DropdownMenuItem icon='edit' onSelect={handlers.edit}>
				Editar
			</DropdownMenuItem>
			<DropdownMenuSub icon='share' label='Compartir'>
				<DropdownMenuItem onSelect={handlers.mail}>
					Correo
				</DropdownMenuItem>
				<DropdownMenuSub label='Enlace'>
					<DropdownMenuItem onSelect={handlers.link}>
						Copiar enlace
					</DropdownMenuItem>
				</DropdownMenuSub>
			</DropdownMenuSub>
			<DropdownMenuSub disabled label='Exportar'>
				<DropdownMenuItem>PDF</DropdownMenuItem>
			</DropdownMenuSub>
		</DropdownMenu>,
	);

	return handlers;
};

const trigger = () => screen.getByRole('button', { name: 'Acciones' });
const item = (name: string) => screen.getByRole('menuitem', { name });

describe(DropdownMenu, () => {
	// hooks
	afterEach(cleanup);

	// tests
	test('starts closed, its trigger saying it has a menu', () => {
		renderMenu({ className: 'extra' });

		expect(trigger()).toHaveAttribute('aria-haspopup', 'menu');
		expect(trigger()).toHaveAttribute('aria-expanded', 'false');
		expect(trigger()).not.toHaveAttribute('aria-controls');
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('an item that keeps it open leaves the focus on itself', async () => {
		const onSelect = vi.fn();

		render(
			<DropdownMenu label='Acciones'>
				<DropdownMenuItem keepsOpen onSelect={onSelect}>
					Ver más
				</DropdownMenuItem>
			</DropdownMenu>,
		);
		await userEvent.click(trigger());
		await userEvent.click(item('Ver más'));

		expect(onSelect).toHaveBeenCalledOnce();
		expect(item('Ver más')).toHaveFocus();
	});

	test('opens from its trigger, named by its label, the focus on its first item', async () => {
		renderMenu();

		await userEvent.click(trigger());

		const menu = screen.getByRole('menu', { name: 'Acciones' });

		expect(trigger()).toHaveAttribute('aria-expanded', 'true');
		expect(trigger()).toHaveAttribute('aria-controls', menu.id);
		expect(
			within(menu)
				.getAllByRole('menuitem')
				.map((entry) => entry.textContent),
		).toStrictEqual(['Editar', 'Duplicar', 'Descargar', 'Quitar acceso']);
		expect(item('Editar')).toHaveFocus();
	});

	test('each icon wears the colour of its action, and what removes keeps the red', async () => {
		render(
			<DropdownMenu label='Acciones'>
				<DropdownMenuItem icon='play'>Ejecutar</DropdownMenuItem>
				<DropdownMenuItem icon='copy'>Copiar</DropdownMenuItem>
				<DropdownMenuItem icon='play' iconTone={null}>
					Quieto
				</DropdownMenuItem>
			</DropdownMenu>,
		);
		await userEvent.click(screen.getByRole('button', { name: 'Acciones' }));

		const toneOf = (name: string) =>
			/data-tone="(?<tone>\w+)"/u.exec(
				screen.getByRole('menuitem', { name }).innerHTML,
			)?.groups?.tone;

		expect(toneOf('Ejecutar')).toBe('run');
		expect(toneOf('Copiar')).toBeUndefined();
		expect(toneOf('Quieto')).toBeUndefined();
	});

	test('names its groups and separates them', async () => {
		renderMenu();

		await userEvent.click(trigger());

		const menu = within(screen.getByRole('menu'));

		expect(
			menu.getByRole('group', { name: 'Zona de riesgo' }),
		).toBeInTheDocument();
		expect(menu.getByRole('separator')).toBeInTheDocument();
	});

	test('opens with the down arrow on its trigger', async () => {
		renderMenu();

		trigger().focus();
		await userEvent.keyboard('{ArrowDown}');

		expect(item('Editar')).toHaveFocus();
	});

	test('moves between its items with the arrows, Home and End, skipping the disabled one', async () => {
		renderMenu();

		await userEvent.click(trigger());
		await userEvent.keyboard('{ArrowDown}');

		expect(item('Descargar')).toHaveFocus();

		await userEvent.keyboard('{End}');

		expect(item('Quitar acceso')).toHaveFocus();

		await userEvent.keyboard('{ArrowDown}');

		expect(item('Editar')).toHaveFocus();

		await userEvent.keyboard('{ArrowUp}');

		expect(item('Quitar acceso')).toHaveFocus();

		await userEvent.keyboard('{Home}');

		expect(item('Editar')).toHaveFocus();
	});

	test('runs the action of an item, closes and gives the focus back', async () => {
		const { edit } = renderMenu();

		await userEvent.click(trigger());
		await userEvent.keyboard('{Enter}');

		expect(edit).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(trigger()).toHaveFocus();
	});

	test('does nothing on a disabled item, which stays in the menu', async () => {
		const { edit } = renderMenu();

		await userEvent.click(trigger());
		await userEvent.click(item('Duplicar'));

		expect(edit).not.toHaveBeenCalled();
		expect(item('Duplicar')).toHaveAttribute('aria-disabled', 'true');
		expect(screen.getByRole('menu')).toBeInTheDocument();
	});

	test('draws an item with an href as a link that keeps its anchor props', async () => {
		renderMenu();

		await userEvent.click(trigger());

		expect(item('Descargar')).toHaveAttribute('href', '/orders/42.pdf');
		expect(item('Descargar')).toHaveAttribute('download');
	});

	test('closes with Escape and gives the focus back, without telling its parents', async () => {
		const onKeyDown = vi.fn();

		renderMenu();
		document.addEventListener('keydown', onKeyDown);

		await userEvent.click(trigger());
		await userEvent.keyboard('{Escape}');

		document.removeEventListener('keydown', onKeyDown);

		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(trigger()).toHaveFocus();
		expect(onKeyDown).not.toHaveBeenCalled();
	});

	test.each([
		{ how: 'Tab', act: () => userEvent.tab() },
		{
			how: 'a press outside',
			act: () =>
				userEvent.click(screen.getByRole('button', { name: 'Fuera' })),
		},
		{ how: 'its trigger', act: () => userEvent.click(trigger()) },
	])('closes with $how', async ({ act }) => {
		renderMenu();

		await userEvent.click(trigger());
		await act();

		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('draws an icon trigger named by its label, and a header before its menu', async () => {
		renderMenu({
			align: 'end',
			header: <strong>Ana Pérez</strong>,
			icon: 'more',
			variant: 'outlined',
		});

		await userEvent.click(trigger());

		// who the menu is about is not one of its items: it is outside the menu element
		expect(screen.getByText('Ana Pérez')).toBeVisible();
		expect(screen.getByRole('menu')).not.toHaveTextContent('Ana Pérez');
	});

	test('takes another trigger, with the props the menu gives it', async () => {
		renderMenu({
			renderTrigger: (props) => (
				<button type='button' {...props}>
					Cuenta de Ana
				</button>
			),
		});

		const custom = screen.getByRole('button', { name: 'Cuenta de Ana' });

		await userEvent.click(custom);

		expect(custom).toHaveAttribute('aria-expanded', 'true');

		await userEvent.keyboard('{Escape}');

		expect(custom).toHaveFocus();
	});

	test('a submenu opens when the pointer rests on its row, and at once with a press', async () => {
		renderSubmenus();

		await userEvent.click(trigger());

		expect(item('Compartir')).toHaveAttribute('aria-haspopup', 'menu');
		expect(item('Compartir')).toHaveAttribute('aria-expanded', 'false');

		await userEvent.hover(item('Compartir'));

		const submenu = await screen.findByRole('menu', { name: 'Compartir' });

		expect(item('Compartir')).toHaveAttribute('aria-expanded', 'true');
		expect(item('Compartir')).toHaveAttribute('aria-controls', submenu.id);
		// the focus stays where it was: the pointer opened it
		expect(item('Editar')).toHaveFocus();

		await userEvent.click(item('Enlace'));

		expect(
			screen.getByRole('menu', { name: 'Enlace' }),
		).toBeInTheDocument();
		expect(screen.getAllByRole('menu')).toHaveLength(3);
	});

	test('the keys open a submenu and close it alone, the focus back on its row', async () => {
		const onKeyDown = vi.fn();

		renderSubmenus();
		document.addEventListener('keydown', onKeyDown);

		await userEvent.click(trigger());
		await userEvent.keyboard('{ArrowDown}{ArrowRight}');

		expect(item('Correo')).toHaveFocus();

		// its arrows stay in it
		await userEvent.keyboard('{ArrowUp}');

		expect(item('Enlace')).toHaveFocus();

		await userEvent.keyboard('{Enter}');

		expect(item('Copiar enlace')).toHaveFocus();

		await userEvent.keyboard('{Escape}');

		expect(item('Enlace')).toHaveFocus();
		expect(screen.getAllByRole('menu')).toHaveLength(2);

		await userEvent.keyboard('{ArrowLeft}');

		expect(item('Compartir')).toHaveFocus();
		expect(screen.getAllByRole('menu')).toHaveLength(1);
		expect(trigger()).toHaveAttribute('aria-expanded', 'true');

		await userEvent.keyboard('{Escape}');
		document.removeEventListener('keydown', onKeyDown);

		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(trigger()).toHaveFocus();
		// no Escape got out, neither the one of the submenu nor the one of the menu
		expect(
			onKeyDown.mock.calls.filter(([event]) => event.key === 'Escape'),
		).toHaveLength(0);
	});

	test('choosing an item of a submenu closes the whole menu and gives the focus back', async () => {
		const { link } = renderSubmenus();

		await userEvent.click(trigger());
		await userEvent.keyboard('{ArrowDown} {End}{ArrowRight}{Enter}');

		expect(link).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(trigger()).toHaveFocus();
	});

	test('a disabled submenu stays in the menu and opens nothing', async () => {
		renderSubmenus();

		await userEvent.click(trigger());

		expect(item('Exportar')).toHaveAttribute('aria-disabled', 'true');

		await userEvent.click(item('Exportar'));
		await userEvent.keyboard('{End}');

		// the keys go over it
		expect(item('Compartir')).toHaveFocus();
		expect(screen.getAllByRole('menu')).toHaveLength(1);
	});

	test('follows its parent when controlled', async () => {
		const onOpenChange = vi.fn();

		renderMenu({ onOpenChange, open: true });

		await userEvent.keyboard('{Escape}');

		expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
		expect(screen.getByRole('menu')).toBeInTheDocument();
	});

	test('a switch says its state, is reached with the keys and leaves the menu open', async () => {
		const onCheckedChange = vi.fn();
		const Switches = () => {
			const [isOn, setOn] = useState(false);

			return (
				<DropdownMenu label='Acciones'>
					<DropdownMenuSwitch
						checked={isOn}
						onCheckedChange={(next) => {
							setOn(next);
							onCheckedChange(next);
						}}
					>
						Modo rápido
					</DropdownMenuSwitch>
					<DropdownMenuSwitch
						checked
						disabled
						onCheckedChange={onCheckedChange}
					>
						Fijo
					</DropdownMenuSwitch>
				</DropdownMenu>
			);
		};

		render(<Switches />);
		await userEvent.click(screen.getByRole('button', { name: 'Acciones' }));

		const fast = screen.getByRole('menuitemcheckbox', {
			name: 'Modo rápido',
		});

		expect(fast).toHaveFocus();
		expect(fast).not.toBeChecked();

		await userEvent.keyboard('{Enter}');

		expect(fast).toBeChecked();
		expect(screen.getByRole('menu')).toBeInTheDocument();

		await userEvent.click(
			screen.getByRole('menuitemcheckbox', { name: 'Fijo' }),
		);

		expect(onCheckedChange).toHaveBeenCalledExactlyOnceWith(true);
	});
});
