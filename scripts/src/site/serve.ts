#!/usr/bin/env node
/**
 * Serve the built website locally: `npm run site:serve` (after `npm run site:build`)
 */
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';

const root = path.resolve(process.argv[2] ?? 'out/site');
const port = parseInt(process.env.PORT ?? process.argv[3] ?? '4173', 10);

const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml'
};

http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    let file = path.join(root, urlPath);
    if (!file.startsWith(root)) {
        res.writeHead(403).end();
        return;
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
        file = path.join(file, 'index.html');
    }
    if (!fs.existsSync(file)) {
        res.writeHead(404).end('not found');
        return;
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
}).listen(port, () => {
    console.log(`Serving ${root} at http://localhost:${port}`);
});
