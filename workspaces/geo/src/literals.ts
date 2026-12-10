// The literals of the package and of @leyyo/caller-types get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { CurrencyCodeItems, ExchangeCurrencyItems } from '@leyyo/caller-types';

defineLiteral(CurrencyCodeItems, 'leyyo.caller.CurrencyCode');
defineLiteral(ExchangeCurrencyItems, 'leyyo.caller.ExchangeCurrency');
