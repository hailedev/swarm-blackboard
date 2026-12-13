import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

import type { Fetch } from './ollama-preflight';

// A fetch that waits as long as its caller does (ADR-0020). Node's own fetch gives up on a
// reply whose headers take more than 300 seconds, whatever signal it was given, and Ollama
// sends the headers of a reply that is not streamed only when the whole reply is ready: a
// call a slow local model needs six minutes for fails at five. This one goes over
// `node:http`, which has no such limit, so the caller's own timeout is the only one. It
// reads the whole body before it resolves, which is all a call that is not streamed needs,
// and it sends string bodies only, which is all the Ollama provider sends.

const urlOf = (input: Parameters<Fetch>[0]): URL =>
  new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

export const patientFetch: Fetch = (input, init) =>
  new Promise<Response>((resolve, reject) => {
    const body = init?.body;
    if (body != null && typeof body !== 'string') {
      reject(new TypeError('patientFetch sends string bodies only'));
      return;
    }
    const url = urlOf(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(
      url,
      { method: init?.method ?? 'GET', headers, signal: init?.signal ?? undefined },
      (reply) => {
        const chunks: Buffer[] = [];
        reply.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        reply.on('error', reject);
        reply.on('end', () => {
          const replyHeaders = new Headers();
          for (const [name, value] of Object.entries(reply.headers)) {
            if (value === undefined) continue;
            for (const item of Array.isArray(value) ? value : [value]) {
              replyHeaders.append(name, item);
            }
          }
          const status = reply.statusCode ?? 502;
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(
            new Response(status === 204 || status === 304 ? null : text, {
              status,
              statusText: reply.statusMessage ?? '',
              headers: replyHeaders,
            }),
          );
        });
      },
    );
    request.on('error', reject);
    request.end(body ?? undefined);
  });
