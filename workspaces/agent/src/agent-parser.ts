import { CallerSettings, LruCache } from '@leyyo/caller';
import { UAParser } from 'ua-parser-js';
import { CallerAgentConfig } from './config/agent.config.ts';

/** What a user agent says about the caller; a part it does not say is `undefined`. */
export interface AgentInfo {
  readonly browser: string | undefined;
  readonly browserVersion: string | undefined;
  readonly os: string | undefined;
  readonly osVersion: string | undefined;
  /** `mobile`, `tablet`, `smarttv`, ...; `undefined` for a desktop. */
  readonly deviceType: string | undefined;
  readonly deviceVendor: string | undefined;
  readonly deviceModel: string | undefined;
  readonly engine: string | undefined;
  readonly cpu: string | undefined;
}

/** Parses `User-Agent` with ua-parser-js; results are kept for the next calls. */
export interface AgentParser {
  /** Settings in code, over `CALLER_AGENT_*`. */
  readonly settings: CallerSettings<CallerAgentConfig>;
  /** What a `User-Agent` value says. */
  parse(userAgent: string): AgentInfo;
}

class AgentParserImpl implements AgentParser {
  readonly settings = new CallerSettings(CallerAgentConfig);
  private readonly _cache = new LruCache<string, AgentInfo>();

  parse(userAgent: string): AgentInfo {
    return this._cache.get(userAgent, (value) => {
      const result = new UAParser(value).getResult();
      return {
        browser: result.browser.name,
        browserVersion: result.browser.version,
        os: result.os.name,
        osVersion: result.os.version,
        deviceType: result.device.type,
        deviceVendor: result.device.vendor,
        deviceModel: result.device.model,
        engine: result.engine.name,
        cpu: result.cpu.architecture,
      };
    });
  }
}

/** The user agent of the caller, also outside a call: `agentParser.parse(value).os`. */
export const agentParser: AgentParser = new AgentParserImpl();
