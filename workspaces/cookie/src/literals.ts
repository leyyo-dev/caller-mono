// The literals of the package get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { CookieSameSiteItems } from './cookie-same-site.ts';

defineLiteral(CookieSameSiteItems, 'leyyo.caller.CookieSameSite');
