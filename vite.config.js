import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import laravel from 'laravel-vite-plugin';
import tailwindcss from '@tailwindcss/vite';

function swVersionPlugin() {
    return {
        name: 'klassiek-sw-version',
        apply: 'build',
        closeBundle() {
            const swPath = path.resolve(process.cwd(), 'public/sw.js');
            if (!fs.existsSync(swPath)) return;

            const manifestPath = path.resolve(process.cwd(), 'public/build/manifest.json');
            const seed = fs.existsSync(manifestPath)
                ? fs.readFileSync(manifestPath, 'utf8')
                : String(Date.now());
            const hash = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 10);
            const version = `klassiek-pos-${hash}`;

            const content = fs.readFileSync(swPath, 'utf8');
            const updated = content.replace(
                /const CACHE_VERSION = ['"][^'"]+['"];/,
                `const CACHE_VERSION = '${version}';`
            );
            if (updated !== content) {
                fs.writeFileSync(swPath, updated, 'utf8');
            }
        },
    };
}

export default defineConfig({
    plugins: [
        laravel({
            input: ['resources/css/app.css', 'resources/js/app.js'],
            refresh: true,
        }),
        tailwindcss(),
        swVersionPlugin(),
    ],
    server: {
        watch: {
            ignored: ['**/storage/framework/views/**'],
        },
    },
});
