import { useSetAtom } from 'jotai';
import { CodeView, type CodeViewProps } from '../code/CodeView.tsx';
import { parseHttpFile } from './http.model.ts';
import { carryTrustAtom } from './http.store.ts';
import { useTemplate } from './template.hook.ts';

/**
 * The text of a `.http` file, with what may be named in it offered as it is written.
 *
 * @param props - code view props
 *
 * @returns source of the requests
 */
export const HttpSource = ({ onChange, ...props }: CodeViewProps) => {
	const { path, text } = props;
	const carryTrust = useSetAtom(carryTrustAtom);
	const { requests, variables } = parseHttpFile(text);
	const template = useTemplate({ file: variables, requests });

	return (
		<CodeView
			{...props}
			onChange={(after) => {
				carryTrust({ after, before: text, path });
				onChange?.(after);
			}}
			template={template}
		/>
	);
};
