import { errorWords } from '../../../ipc/error-words.ts';
import { Alert, Button, Field, Textarea } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type GrpcMethod, type GrpcService } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { isTrusted, trustMark } from '../../viewers/http/http-trust.model.ts';
import {
	setBody,
	setProtos,
	setTarget,
} from '../../viewers/http/http-edit.model.ts';
import { type HttpEntry } from '../../viewers/http/http.model.ts';
import { httpTrustAtom } from '../../viewers/http/http.store.ts';
import styles from './Live.module.css';

export interface ServicePickerProps {
	entry: HttpEntry;
	index: number;
	path: string;
	readOnly: boolean;
	text: string;
	onChange: (text: string) => void;
}

/** The host of an address, with what it speaks: what a method is written after. */
const hostOf = (url: string) =>
	/^(?:[a-z]+:\/\/)?[^\s/]*/iu.exec(url)?.[0] ?? '';

const lines = (text: string) =>
	text
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean);

/**
 * What a gRPC server may be asked: its services, read from the `.proto` files or from
 * the server itself. The one that is picked is written in the request, with a message
 * to start from.
 *
 * @param props - service picker props
 *
 * @returns service picker
 */
export const ServicePicker = ({
	entry,
	index,
	onChange,
	path,
	readOnly,
	text,
}: ServicePickerProps) => {
	const texts = useAppTexts().api.live;
	const trust = useAtomValue(httpTrustAtom);
	const [services, setServices] = useState<GrpcService[] | null>(null);
	const [problem, setProblem] = useState('');
	const [isLoading, setLoading] = useState(false);
	const host = hostOf(entry.url);
	const load = async () => {
		setLoading(true);
		setProblem('');

		try {
			setServices(
				await ipc().live.services({
					fresh: false,
					id: crypto.randomUUID(),
					index,
					path,
					text,
					trusted:
						trustMark(text) !== null &&
						isTrusted(trust, path, text),
				}),
			);
		} catch (error) {
			setServices(null);
			setProblem(errorWords(error));
		} finally {
			setLoading(false);
		}
	};
	const pick = ({ path: method, sample }: GrpcMethod) => {
		const next = setTarget(text, index, { url: `${host}/${method}` });

		// what was written by hand is not thrown away
		onChange(entry.body?.trim() ? next : setBody(next, index, sample));
	};

	return (
		<div className={styles.services}>
			<Field hint={texts.protosHint} label={texts.protos}>
				<Textarea
					defaultValue={entry.protos.join('\n')}
					key={`protos:${entry.protos.join('\n')}`}
					onBlur={(event) =>
						onChange(
							setProtos(text, index, {
								protos: lines(event.target.value),
							}),
						)
					}
					placeholder='./protos/greeter.proto'
					readOnly={readOnly}
					rows={2}
					spellCheck={false}
				/>
			</Field>
			{entry.protos.length > 0 && (
				<Field hint={texts.protoPathsHint} label={texts.protoPaths}>
					<Textarea
						defaultValue={entry.protoPaths.join('\n')}
						key={`paths:${entry.protoPaths.join('\n')}`}
						onBlur={(event) =>
							onChange(
								setProtos(text, index, {
									paths: lines(event.target.value),
								}),
							)
						}
						placeholder='../shared'
						readOnly={readOnly}
						rows={2}
						spellCheck={false}
					/>
				</Field>
			)}
			<Button
				disabled={host === ''}
				icon='refresh'
				loading={isLoading}
				onClick={() => void load()}
				size='sm'
				variant='outlined'
			>
				{entry.protos.length > 0 ? texts.readProtos : texts.askServer}
			</Button>
			{problem && <Alert tone='danger'>{problem}</Alert>}
			{services?.length === 0 && <p>{texts.noServices}</p>}
			{services?.map(({ methods, name }) => (
				<section aria-label={name} key={name}>
					<h3>{name}</h3>
					<ul>
						{methods.map((method) => {
							const isOn = entry.url.endsWith(`/${method.path}`);

							return (
								<li key={method.path}>
									<button
										aria-pressed={isOn}
										disabled={readOnly}
										onClick={() => pick(method)}
										type='button'
									>
										<span>{method.name}</span>
										<small>
											{
												texts.streams[
													method.isClientStreaming
														? method.isServerStreaming
															? 'both'
															: 'client'
														: method.isServerStreaming
															? 'server'
															: 'none'
												]
											}
										</small>
									</button>
								</li>
							);
						})}
					</ul>
				</section>
			))}
		</div>
	);
};
