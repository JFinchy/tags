import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  expect,
  expectClosedDuringNavigation,
  sendMessage,
  test,
  waitForTabCount,
} from './support/no-twins-fixtures';

// Two real local servers on ephemeral ports: the port is the only thing that
// tells the two sites apart, which is the case dev servers hit in practice.

let servers: http.Server[] = [];
let portA = 0;
let portB = 0;

function listen(): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><title>port test</title><p>ok</p>');
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test.beforeAll(async () => {
  servers = [await listen(), await listen()];
  portA = (servers[0].address() as AddressInfo).port;
  portB = (servers[1].address() as AddressInfo).port;
});

test.afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
});

test.describe('No Twins - ports', () => {
  test('the same host on different ports is not a duplicate', async ({ context, background }) => {
    const a = await context.newPage();
    await a.goto(`http://localhost:${portA}/`);
    const b = await context.newPage();
    await b.goto(`http://localhost:${portB}/`);

    await waitForTabCount(background, 'localhost:', 2);
    expect(a.isClosed()).toBe(false);
    expect(b.isClosed()).toBe(false);
  });

  test('a second tab on the same host and port closes', async ({ context, background }) => {
    const a = await context.newPage();
    await a.goto(`http://localhost:${portA}/`);
    await waitForTabCount(background, `localhost:${portA}`, 1);

    const dupe = await context.newPage();
    await expectClosedDuringNavigation(dupe, `http://localhost:${portA}/`);
    await waitForTabCount(background, `localhost:${portA}`, 1);
  });

  test('a rule naming one port only exempts that port', async ({
    context,
    background,
    extensionId,
  }) => {
    await sendMessage(context, extensionId, {
      type: 'ADD_RULE',
      payload: { pattern: `localhost:${portA}`, preventDuplicates: false },
    });

    const a1 = await context.newPage();
    await a1.goto(`http://localhost:${portA}/`);
    const a2 = await context.newPage();
    await a2.goto(`http://localhost:${portA}/`);
    await waitForTabCount(background, `localhost:${portA}`, 2);

    const b1 = await context.newPage();
    await b1.goto(`http://localhost:${portB}/`);
    await waitForTabCount(background, `localhost:${portB}`, 1);
    const b2 = await context.newPage();
    await expectClosedDuringNavigation(b2, `http://localhost:${portB}/`);
    await waitForTabCount(background, `localhost:${portB}`, 1);
    expect(a1.isClosed()).toBe(false);
    expect(a2.isClosed()).toBe(false);
  });
});
