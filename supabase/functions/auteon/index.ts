import { createHandler } from './bridge.mjs';

Deno.serve(createHandler({env: Deno.env.get.bind(Deno.env), request: fetch}));
