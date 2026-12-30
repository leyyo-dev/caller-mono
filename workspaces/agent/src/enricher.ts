import { callerWriter, callerHeaders, defineCallerEnricher } from '@leyyo/caller';
import { agentParser, type AgentInfo, type ClientHints } from './agent-parser.ts';

/**
 * A UUID of any version, as the app keeps it.
 * @see RFC 9562 4
 */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const def = defineCallerEnricher(
  'leyyo.caller.CallerAgent',
  (ctx) => {
    const settings = agentParser.settings.current;
    if (settings === undefined) {
      return;
    }
    const deviceId =
      settings.deviceHeader === '' ? undefined : callerHeaders.read(ctx, settings.deviceHeader);
    // Anything else than a UUID is left out, so no name or phone number lands in the field.
    if (deviceId !== undefined && UUID.test(deviceId)) {
      callerWriter.set('deviceId', deviceId.toLowerCase());
    }
    const value = callerHeaders.read(ctx, settings.header);
    const hints: ClientHints = {};
    if (settings.hasClientHints) {
      const brands = callerHeaders.read(ctx, 'Sec-CH-UA');
      const platform = callerHeaders.read(ctx, 'Sec-CH-UA-Platform');
      const mobile = callerHeaders.read(ctx, 'Sec-CH-UA-Mobile');
      Object.assign(
        hints,
        brands === undefined ? {} : { brands },
        platform === undefined ? {} : { platform },
        mobile === undefined ? {} : { mobile },
      );
    }
    if (value === undefined && Object.keys(hints).length === 0) {
      return;
    }
    const info = agentParser.parse(value, hints);
    for (const [field, found] of Object.entries(info) as [keyof AgentInfo, string | undefined][]) {
      if (found !== undefined) {
        callerWriter.set(field, found);
      }
    }
  },
  { isReplacedByGateway: true },
);

/**
 * Middleware that writes the browser, OS, device, engine and CPU of the caller
 * (`caller.browser`, `caller.deviceType`, ...) from `User-Agent`, corrected by the User-Agent
 * Client Hints the browser sent (`Sec-CH-UA`, `Sec-CH-UA-Platform`, `Sec-CH-UA-Mobile`;
 * `CALLER_AGENT_HAS_CLIENT_HINTS`), and the id of its device (`caller.deviceId`) from the
 * `Device-Id` header the caller's app sends: `@CallerAgent()` on a controller or a route, or
 * `pipeline.use(registry.get(CallerAgent))` for every call. It sends no `Accept-CH`: these three
 * hints come on every HTTPS request of a Chromium browser without it, and the high-entropy ones
 * it would ask for (full version, platform version, model) are fingerprinting surface the
 * caller fields do not need.
 * @see W3C User-Agent Client Hints
 */
export const CallerAgent = def.factory(() => def.decorate());
