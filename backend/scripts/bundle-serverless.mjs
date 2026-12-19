// Bundles the compiled API (dist/serverless.js) into one ES module for Vercel's function runtime, whose
// loader can't require() ES modules (e.g. @nestjs/throttler, a CommonJS package, requiring @nestjs/common).
// Native and self-contained packages stay external; Nest's optional add-ons are absent on purpose.
import { build } from 'esbuild';

await build({
  entryPoints: ['dist/serverless.js'],
  outfile: 'dist-serverless/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  // CommonJS code inside the bundle still calls require() for Node's built-in modules.
  banner: { js: "import { createRequire as __wtCreateRequire } from 'node:module'; const require = __wtCreateRequire(import.meta.url);" },
  external: [
    '@node-rs/argon2', 'pg-native', 'unpdf', 'mammoth', '@vercel/functions',
    '@nestjs/microservices', '@nestjs/microservices/*', '@nestjs/websockets', '@nestjs/websockets/*',
    '@fastify/*', 'class-transformer/storage', '@mikro-orm/core', '@nestjs/mongoose', '@nestjs/typeorm',
  ],
  logLevel: 'warning',
});
console.log('Bundled the API for serverless hosting: dist-serverless/index.mjs');
