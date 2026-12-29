import { ErrorDef, UnprocessableContentError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * What a client sent for a `-wide` field cannot be filled: the amount is not a finite number (or
 * too large to keep exactly), the currency is not an ISO 4217 code, the unit is not of the field's
 * lookup or of another kind than the shown ones, the date is not an ISO 8601 instant (a
 * day for `fiscal-wide`), the time zone is not an IANA one, or the country has no fiscal year; 422.
 * Params: `widget` (`money-wide`, `unit-wide`, `date-wide`, `fiscal-wide`) and `part` (`value`,
 * `amount`, `currency`, `unit`, `date`, `timeZone`, `country`); never the value itself.
 */
@ErrorDef(FQN, {
  message: 'The {{part}} of a {{widget}} value is not valid',
})
export class InvalidWideValueError extends UnprocessableContentError {}
