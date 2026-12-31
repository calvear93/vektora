/** What is long to say in a row, by what is written in the file. */
const SHORT: Partial<Record<string, string>> = {
	GRPC: 'gRPC',
	SOCKETIO: 'IO',
	WEBSOCKET: 'WS',
};

/**
 * What a request speaks, as it is said in a row.
 *
 * @param method - its method, as the file has it
 *
 * @returns what is shown
 */
export const methodLabel = (method: string) => SHORT[method] ?? method;
