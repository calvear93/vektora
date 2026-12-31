import { Button, Icon, Popover } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configOf, updateConfigAtom } from '../../../store/config.store.ts';
import { variablesAskAtom } from '../../variables/variables.store.ts';
import { httpSessionAtom } from '../../viewers/http/http.store.ts';
import { variablesInUse } from '../../viewers/http/template.model.ts';
import { environmentTone } from './environment.model.ts';
import styles from './ApiClient.module.css';

export interface EnvironmentPickerProps {
	/** What the lines `@name = value` of the file on show say. */
	file?: Readonly<Record<string, string>>;
}

/**
 * The environment requests go to, with a colour that warns of the one people use.
 * Pressed, another one is chosen, and the values in use are at hand.
 *
 * @param props - environment picker props
 *
 * @returns environment picker
 */
export const EnvironmentPicker = ({ file }: EnvironmentPickerProps) => {
	const app = useAppTexts();
	const texts = app.http;
	const http = useAtomValue(configOf('http'))?.http;
	const session = useAtomValue(httpSessionAtom);
	const updateConfig = useSetAtom(updateConfigAtom);
	const ask = useSetAtom(variablesAskAtom);
	const [isOpen, setOpen] = useState(false);

	if (!http) return null;

	const names = http.environments.map(({ name }) => name);
	const active = names.includes(http.activeEnvironment)
		? http.activeEnvironment
		: '';
	const values = variablesInUse({ file, http, session: session.variables });
	const use = (name: string) => {
		void updateConfig((held) => ({
			...held,
			http: { ...held.http, activeEnvironment: name },
		}));
		setOpen(false);
	};

	return (
		<Popover
			align='end'
			className={styles.picker}
			label={texts.environmentOf(active || texts.noEnvironment)}
			onOpenChange={setOpen}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={texts.environmentOf(
						active || texts.noEnvironment,
					)}
					className={styles.environment}
					data-tone={environmentTone(active)}
					type='button'
				>
					<span className={styles.dot} />
					<span className={styles.cut}>
						{active || texts.noEnvironment}
					</span>
					<Icon name='chevron-down' size='sm' />
				</button>
			)}
		>
			<div className={styles.environments}>
				<ul aria-label={texts.environment}>
					{['', ...names].map((name) => (
						<li key={name}>
							<button
								aria-pressed={name === active}
								data-tone={environmentTone(name)}
								onClick={() => use(name)}
								type='button'
							>
								<span className={styles.dot} />
								<span className={styles.cut}>
									{name || texts.noEnvironment}
								</span>
								{name === active && (
									<Icon name='check' size='sm' />
								)}
							</button>
						</li>
					))}
				</ul>
				<div className={styles.values}>
					<strong>{app.api.values}</strong>
					{values.length === 0 && <p>{app.api.noValues}</p>}
					<dl>
						{values.map(({ name, source, value }) => (
							<div key={name} title={texts.names.sources[source]}>
								<dt>{name}</dt>
								<dd>
									{/^\{\{\s*secret:/u.test(value)
										? texts.names.hidden
										: value}
								</dd>
							</div>
						))}
					</dl>
					<Button
						icon='edit'
						onClick={() => {
							setOpen(false);
							ask({ environment: active });
						}}
						size='sm'
						variant='ghost'
					>
						{app.api.editValues}
					</Button>
				</div>
			</div>
		</Popover>
	);
};
