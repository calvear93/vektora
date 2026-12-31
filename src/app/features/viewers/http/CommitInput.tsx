import { Input, type InputProps } from '#libs/ui-core';
import { useState } from 'react';

export interface CommitInputProps extends Omit<
	InputProps,
	'onChange' | 'value'
> {
	value: string;
	onCommit: (value: string) => void;
}

/**
 * A field whose value is tidied up as it is kept: while the person is in it, it shows
 * what they typed.
 *
 * @param props - commit input props
 *
 * @returns field
 */
export const CommitInput = ({
	onCommit,
	value,
	...props
}: CommitInputProps) => {
	const [typed, setTyped] = useState<string | null>(null);

	return (
		<Input
			{...props}
			onBlur={() => setTyped(null)}
			onChange={(event) => {
				setTyped(event.target.value);
				onCommit(event.target.value);
			}}
			spellCheck={false}
			value={typed ?? value}
		/>
	);
};
