// @ts-check
import { createHash } from 'node:crypto';
import { createServer as createHttp } from 'node:http';
import { createServer as createHttp2 } from 'node:http2';
import { createServer as createTcp } from 'node:net';

/*
 * Servers of this machine that speak each protocol, written by hand and only as much as
 * a check needs: what the app understands is told by someone else than its own code.
 */

const listen = (server) =>
	new Promise((done) =>
		server.listen(0, '127.0.0.1', () => done(server.address().port)),
	);

/** A frame of a WebSocket, from a server: with no mask. */
const frame = (text, opcode = 1) => {
	const body = Buffer.from(text);
	const head =
		body.length < 126
			? Buffer.from([0x80 | opcode, body.length])
			: Buffer.from([
					0x80 | opcode,
					126,
					body.length >> 8,
					body.length & 255,
				]);

	return Buffer.concat([head, body]);
};

/** Takes the whole frames out of what came; gives them, and what is left. */
const readFrames = (data) => {
	const frames = [];
	let rest = data;

	while (rest.length >= 2) {
		const long = (rest[1] & 127) === 126;
		const size = long
			? rest.length >= 4
				? rest.readUInt16BE(2)
				: 0
			: rest[1] & 127;
		const from = long ? 4 : 2;

		if (rest.length < from + 4 + size) break;

		const mask = rest.subarray(from, from + 4);
		const body = Buffer.from(rest.subarray(from + 4, from + 4 + size));

		for (let at = 0; at < body.length; at += 1) body[at] ^= mask[at % 4];
		frames.push({ body, opcode: rest[0] & 15 });
		rest = rest.subarray(from + 4 + size);
	}

	return { frames, rest };
};

/**
 * An HTTP server with a WebSocket at `/ws` that repeats what it is told, Socket.IO at
 * `/socket.io/`, and events at `/events`.
 *
 * @returns its port, how many connections it has, and what closes it
 */
export const startWeb = async () => {
	const sockets = new Set();
	const seen = [];
	const server = createHttp((request, response) => {
		if (!request.url?.startsWith('/events')) {
			response.writeHead(404).end();

			return;
		}

		response.writeHead(200, { 'content-type': 'text/event-stream' });
		let turn = 0;
		const timer = setInterval(() => {
			turn += 1;
			response.write(
				`event: price\nid: ${turn}\ndata: {"turn":${turn}}\n\n`,
			);
		}, 150);

		sockets.add(response);
		response.on('close', () => {
			clearInterval(timer);
			sockets.delete(response);
		});
	});

	server.on('upgrade', (request, socket) => {
		const key = createHash('sha1')
			.update(
				`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
			)
			.digest('base64');
		const isRooms = request.url?.startsWith('/socket.io/');
		let left = Buffer.alloc(0);

		seen.push(request.headers);
		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
		socket.on('error', () => undefined);
		socket.write(
			`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`,
		);
		if (isRooms)
			socket.write(
				frame(
					'0{"sid":"e2e","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
				),
			);

		socket.on('data', (data) => {
			const { frames, rest } = readFrames(Buffer.concat([left, data]));

			left = rest;
			for (const { body, opcode } of frames) {
				const text = body.toString();

				if (opcode === 8) {
					socket.end(frame(body, 8));
				} else if (!isRooms) {
					if (opcode === 1 || opcode === 2)
						socket.write(frame(body, opcode));
				} else if (text.startsWith('40')) {
					socket.write(frame('40{"sid":"room"}'));
				} else if (text.startsWith('42')) {
					const { ack, said } =
						/^42(?<ack>\d*)(?<said>\[.*\])$/su.exec(text)?.groups ??
						{};

					if (ack) socket.write(frame(`43${ack}["taken"]`));
					socket.write(frame(`42${said}`));
				}
			}
		});
	});

	return {
		close: () => {
			for (const socket of sockets) socket.destroy();
			server.close();
		},
		open: () => sockets.size,
		port: await listen(server),
		seen,
	};
};

/** What the gRPC server speaks; the check writes it beside its requests. */
export const PROTO = `syntax = "proto3";
package e2e.v1;
message Ask { string name = 1; }
message Answer { string text = 1; }
service Greeter {
  rpc Hello (Ask) returns (Answer);
  rpc Count (Ask) returns (stream Answer);
  rpc Fail (Ask) returns (Answer);
}
`;

/** A message with a text in its first field. */
const grpcMessage = (text) => {
	const body = Buffer.from(text);
	const message = Buffer.concat([Buffer.from([0x0a, body.length]), body]);
	const head = Buffer.alloc(5);

	head.writeUInt32BE(message.length, 1);

	return Buffer.concat([head, message]);
};

/**
 * A gRPC server over plain HTTP/2, that greets.
 *
 * @returns its port, the headers it was asked with, and what closes it
 */
export const startGrpc = async () => {
	const server = createHttp2();
	const sessions = new Set();
	const seen = [];

	server.on('session', (session) => {
		sessions.add(session);
		session.on('close', () => sessions.delete(session));
	});
	server.on('stream', (stream, headers) => {
		const parts = [];

		seen.push(headers);
		stream.on('error', () => undefined);
		stream.on('data', (data) => parts.push(data));
		stream.on('end', () => {
			const asked = Buffer.concat(parts);
			const name = asked.subarray(7, 7 + (asked[6] ?? 0)).toString();
			const method = String(headers[':path']).split('/').at(-1);
			const isFailed = method === 'Fail';

			stream.respond(
				{ ':status': 200, 'content-type': 'application/grpc' },
				{ waitForTrailers: true },
			);
			stream.on('wantTrailers', () =>
				stream.sendTrailers(
					isFailed
						? {
								'grpc-message': 'nobody%20here',
								'grpc-status': '5',
							}
						: { 'grpc-status': '0' },
				),
			);
			if (!isFailed)
				for (let at = 0; at < (method === 'Count' ? 3 : 1); at += 1)
					stream.write(grpcMessage(`hello ${name} ${at}`));
			stream.end();
		});
	});

	return {
		close: () => {
			for (const session of sessions) session.destroy();
			server.close();
		},
		port: await listen(server),
		seen,
	};
};

const mqttText = (text) => {
	const body = Buffer.from(text);

	return Buffer.concat([
		Buffer.from([body.length >> 8, body.length & 255]),
		body,
	]);
};
const mqttPacket = (first, body) =>
	Buffer.concat([Buffer.from([first, body.length]), body]);

/**
 * An MQTT 3.1.1 server for one: what is published comes back to who subscribed. Its
 * packets are short, with one byte for their length.
 *
 * @returns its port, how many connections it has, and what closes it
 */
export const startMqtt = async () => {
	const sockets = new Set();
	const server = createTcp((socket) => {
		let left = Buffer.alloc(0);
		const filters = [];

		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
		socket.on('error', () => undefined);
		socket.on('data', (data) => {
			left = Buffer.concat([left, data]);

			while (left.length >= 2 && left.length >= 2 + left[1]) {
				const first = left[0];
				const body = Buffer.from(left.subarray(2, 2 + left[1]));

				left = left.subarray(2 + body.length);

				switch (first >> 4) {
					case 1: {
						socket.write(mqttPacket(0x20, Buffer.from([0, 0])));

						break;
					}
					case 3: {
						const size = body.readUInt16BE(0);
						const topic = body.subarray(2, 2 + size).toString();
						const qos = (first >> 1) & 3;
						const from = 2 + size + (qos > 0 ? 2 : 0);

						if (qos === 1)
							socket.write(
								mqttPacket(
									0x40,
									body.subarray(2 + size, 4 + size),
								),
							);
						if (
							filters.some((filter) =>
								topic.startsWith(
									filter.replace(/[#+].*$/u, ''),
								),
							)
						)
							socket.write(
								mqttPacket(
									0x30,
									Buffer.concat([
										mqttText(topic),
										body.subarray(from),
									]),
								),
							);

						break;
					}
					case 8: {
						const size = body.readUInt16BE(2);

						filters.push(body.subarray(4, 4 + size).toString());
						socket.write(
							mqttPacket(
								0x90,
								Buffer.concat([
									body.subarray(0, 2),
									Buffer.from([body[4 + size]]),
								]),
							),
						);

						break;
					}
					case 12: {
						socket.write(mqttPacket(0xd0, Buffer.alloc(0)));

						break;
					}
					case 14: {
						socket.end();

						break;
					}
				}
			}
		});
	});

	return {
		close: () => {
			for (const socket of sockets) socket.destroy();
			server.close();
		},
		open: () => sockets.size,
		port: await listen(server),
	};
};
