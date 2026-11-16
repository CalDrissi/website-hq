// Keystatic API route — handles reads/writes and (in github mode) the OAuth
// flow. All HTTP methods go through the one generated handler.
import { makeHandler } from '@keystatic/astro/api';
import keystaticConfig from '../../../../keystatic.config';

export const prerender = false;

export const ALL = makeHandler({ config: keystaticConfig });
