import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';

/** RGBA of one pixel of a 32x32 icon. */
type Paint = (x: number, y: number) => [number, number, number, number];

function png(paint: Paint): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(32, 0);
  header.writeUInt32BE(32, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Array.from({ length: 32 }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: 32 }, (_, x) => paint(x, y)).flat()])
  );
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const ring = (x: number, y: number) => {
  const d = Math.hypot(x - 15.5, y - 15.5);
  return d < 15 && d > 7;
};
const mark =
  (r: number, g: number, b: number): Paint =>
  (x, y) =>
    ring(x, y) ? [r, g, b, 255] : [0, 0, 0, 0];

export const ICONS: Record<string, Paint> = {
  red: mark(220, 40, 40),
  white: mark(255, 255, 255),
  black: mark(20, 20, 20),
  square: (x, y) => (x < 16 === y < 16 ? [30, 100, 220, 255] : [250, 190, 40, 255]),
};

/** Pages whose icon is named by their first path segment: `/white/x` links `/icons/white.png`. */
export async function startIconSite(icon?: string) {
  let count = 0;
  const server = http.createServer((req, res) => {
    count += 1;
    const [, first = '', second = ''] = new URL(req.url ?? '/', 'http://local').pathname.split('/');
    const paint = first === 'icons' ? ICONS[second.replace('.png', '')] : undefined;
    if (paint) return res.writeHead(200, { 'content-type': 'image/png' }).end(png(paint));
    if (first === 'favicon.ico') return res.writeHead(404).end();
    res
      .writeHead(200, { 'content-type': 'text/html' })
      .end(
        `<!doctype html><link rel="icon" href="/icons/${icon ?? first}.png"><title>${first}</title>`
      );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests: () => count,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
