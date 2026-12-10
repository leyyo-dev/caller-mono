// The literals of the package get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { CurrencyCodeItems } from './currency-code.ts';
import { ExchangeCurrencyItems } from './exchange-currency.ts';

defineLiteral(CurrencyCodeItems, 'leyyo.caller.CurrencyCode');
defineLiteral(ExchangeCurrencyItems, 'leyyo.caller.ExchangeCurrency');
