import './leyyo/guard.ts';

export { CallerIpConfig } from './config/ip.config.ts';
export { ipResolver, type IpKind, type IpLocation, type IpResolver } from './ip-resolver.ts';
export { CallerIp } from './enricher.ts';
// geoip-lite is not re-exported: importing it loads its data (about 100 MB) at once.
export { default as proxyAddr } from 'proxy-addr';
