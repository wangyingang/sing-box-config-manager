/** Target platform IDs shared by native templates and their callers. */
export const TARGET_PLATFORMS = Object.freeze([
  'windows', 'macos-standalone', 'macos-appstore', 'ios', 'android',
] as const);

export type TargetPlatform = typeof TARGET_PLATFORMS[number];

export function isTargetPlatform(value: unknown): value is TargetPlatform {
  return TARGET_PLATFORMS.some(platform => platform === value);
}
