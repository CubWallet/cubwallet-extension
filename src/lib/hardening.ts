/**
 * SES lockdown: freezes JS intrinsics so prototype-pollution from any bundled dependency
 * cannot tamper with built-ins used by the crypto / serialization code.
 * In the default (LavaMoat) build, lockdown is inlined by @lavamoat/webpack before any
 * module runs and each npm package is confined to a Compartment by lavamoat/webpack/policy.json.
 * With LAVAMOAT=0 we fall back to a plain SES lockdown here.
 */
declare const __LAVAMOAT__: boolean;
declare const require: (m: string) => unknown;
declare const lockdown: (opts?: Record<string, unknown>) => void;

if (!__LAVAMOAT__) {
  require('ses');
  lockdown({ errorTaming: 'unsafe', consoleTaming: 'unsafe', overrideTaming: 'severe', stackFiltering: 'verbose', domainTaming: 'unsafe' });
}
export {};
