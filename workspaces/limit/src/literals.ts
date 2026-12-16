// The literals of the package get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { RateLimitAnonymousItems } from './rate-limit-anonymous.ts';
import { RateLimitFieldItems } from './rate-limit-field.ts';
import { RateLimitRedisLibraryItems } from './rate-limit-redis-library.ts';

defineLiteral(RateLimitFieldItems, 'leyyo.caller.RateLimitField');
defineLiteral(RateLimitAnonymousItems, 'leyyo.caller.RateLimitAnonymous');
defineLiteral(RateLimitRedisLibraryItems, 'leyyo.caller.RateLimitRedisLibrary');
