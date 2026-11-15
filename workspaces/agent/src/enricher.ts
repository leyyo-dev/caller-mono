import { caller, callerHeaders, defineCallerEnricher } from '@leyyo/caller';
import { agentParser, type AgentInfo } from './agent-parser.ts';

const def = defineCallerEnricher(
  'leyyo.caller.CallerAgent',
  (ctx) => {
    const header = agentParser.settings.current?.header;
    const value = header === undefined ? undefined : callerHeaders.read(ctx, header);
    if (value === undefined) {
      return;
    }
    const info = agentParser.parse(value);
    for (const [field, found] of Object.entries(info) as [keyof AgentInfo, string | undefined][]) {
      if (found !== undefined) {
        caller.set(field, found);
      }
    }
  },
  { isReplacedByGateway: true },
);

/**
 * Middleware that writes the browser, OS, device, engine and CPU of the caller
 * (`caller.browser`, `caller.deviceType`, ...): `@CallerAgent()` on a controller or a route, or
 * `pipeline.use(registry.get(CallerAgent))` for every call.
 */
export const CallerAgent = def.factory(() => def.decorate());
