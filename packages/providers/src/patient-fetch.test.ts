import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { patientFetch } from './patient-fetch';

// A server on the loopback interface, as run-solve.test.ts has: nothing leaves the machine.
let server: Server | undefined;

const listen = async (handler: Parameters<typeof createServer>[1]): Promise<string> => {
  const made = createServer(handler);
  server = made;
  await new Promise<void>((resolve) => {
    made.listen(0, '127.0.0.1', resolve);
  });
  const { port } = made.address() as AddressInfo;
  return `http://127.0.0.1:${String(port)}`;
};

afterEach(async () => {
  const open = server;
  server = undefined;
  if (open === undefined) return;
  open.closeAllConnections();
  await new Promise<void>((resolve) => {
    open.close(() => {
      resolve();
    });
  });
});

describe('patientFetch', () => {
  it('posts a string body with its headers and returns the reply as a Response', async () => {
    const base = await listen((request, reply) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        reply.writeHead(200, { 'content-type': 'application/json', 'x-seen': request.url ?? '' });
        reply.end(
          JSON.stringify({
            method: request.method,
            type: request.headers['content-type'],
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown,
          }),
        );
      });
    });
    const response = await patientFetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'm', stream: false }),
    });
    expect(response.ok).toBe(true);
    expect(response.headers.get('x-seen')).toBe('/api/chat');
    expect(await response.json()).toEqual({
      method: 'POST',
      type: 'application/json',
      body: { model: 'm', stream: false },
    });
  });

  it('defaults to GET and accepts a URL', async () => {
    const base = await listen((request, reply) => {
      reply.writeHead(200, { 'content-type': 'text/plain' });
      reply.end(`${request.method ?? ''} ${request.url ?? ''}`);
    });
    const response = await patientFetch(new URL(`${base}/api/version`));
    expect(await response.text()).toBe('GET /api/version');
  });

  it('hands an error status back as a Response, not as a rejection', async () => {
    const base = await listen((_request, reply) => {
      reply.writeHead(404, { 'content-type': 'application/json' });
      reply.end(JSON.stringify({ error: 'model not found' }));
    });
    const response = await patientFetch(`${base}/api/chat`, { method: 'POST', body: '{}' });
    expect(response.ok).toBe(false);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'model not found' });
  });

  it('rejects when the signal aborts before the reply comes', async () => {
    const base = await listen(() => {
      // never answers
    });
    const controller = new AbortController();
    const pending = patientFetch(`${base}/api/chat`, {
      method: 'POST',
      body: '{}',
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects when nothing listens', async () => {
    const base = await listen((_request, reply) => {
      reply.end();
    });
    const open = server;
    server = undefined;
    await new Promise<void>((resolve) => {
      open?.close(() => {
        resolve();
      });
    });
    await expect(patientFetch(`${base}/api/version`)).rejects.toBeInstanceOf(Error);
  });

  it('refuses a body that is not a string', async () => {
    await expect(
      patientFetch('http://127.0.0.1:1/api/chat', { method: 'POST', body: new Uint8Array(2) }),
    ).rejects.toBeInstanceOf(TypeError);
  });
});
