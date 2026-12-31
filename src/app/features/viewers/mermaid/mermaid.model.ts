/** What is wrong with a Mermaid text: why, what of it, and on what line, from one. */
export interface MermaidProblem {
	from: number;
	line: number;
	message: string;
	to: number;
}

const numberIn = (error: unknown, name: string) => {
	const value =
		typeof error === 'object' && error !== null
			? (error as Record<string, unknown>)[name]
			: undefined;

	return typeof value === 'number' ? value : undefined;
};

/**
 * What an error of Mermaid says, and where in the text it is.
 *
 * @param error - what Mermaid threw
 * @param text - the text it was given
 *
 * @returns the problem, on the first line when the error does not say where
 */
export const mermaidProblem = (
	error: unknown,
	text: string,
): MermaidProblem => {
	const short =
		typeof error === 'object' && error !== null && 'shortMessage' in error
			? error.shortMessage
			: undefined;
	const message =
		typeof short === 'string'
			? short
			: error instanceof Error
				? error.message
				: String(error);
	const from = Math.min(numberIn(error, 'offset') ?? 0, text.length);

	return {
		from,
		line: numberIn(error, 'line') ?? 1,
		message: message.split('\n', 1)[0] ?? '',
		to: Math.min(from + (numberIn(error, 'length') ?? 0), text.length),
	};
};

/** The diagrams one can start from. */
export const STARTERS = {
	flow: `flowchart LR
    start([Start]) --> check{Is it ready?}
    check -- Yes --> send[Send it]
    check -- No --> fix[Fix it]
    fix --> check
    send --> done([Done])
`,
	sequence: `sequenceDiagram
    actor Person
    participant App
    participant API
    Person->>App: Open the page
    App->>API: GET /items
    API-->>App: 200, the items
    App-->>Person: Show them
`,
	er: `erDiagram
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ LINE : has
    CUSTOMER {
        int id PK
        string name
    }
    ORDER {
        int id PK
        int customer_id FK
        date placed_on
    }
    LINE {
        int order_id FK
        string product
        int quantity
    }
`,
	class: `classDiagram
    class Shape {
        <<interface>>
        +area() number
    }
    class Circle {
        +number radius
    }
    class Square {
        +number side
    }
    Shape <|.. Circle
    Shape <|.. Square
`,
	state: `stateDiagram-v2
    [*] --> Draft
    Draft --> Review : send
    Review --> Draft : ask for changes
    Review --> Published : approve
    Published --> [*]
`,
	gantt: `gantt
    title Plan
    dateFormat YYYY-MM-DD
    section Design
    Research : done, a1, 2026-01-05, 5d
    Sketches : active, a2, after a1, 4d
    section Build
    First version : b1, after a2, 10d
    Release : milestone, after b1, 0d
`,
} as const;

export type Starter = keyof typeof STARTERS;

export const STARTER_IDS = Object.keys(STARTERS) as Starter[];
