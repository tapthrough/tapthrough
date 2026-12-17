import type { NativePlatform } from '@tapthrough/protocol'

export interface PlatformUpdate {
  platform: NativePlatform
  updateGroupId: string
  runtimeVersion: string
  /** Where the published manifest (and the app config it carries) can be read. */
  manifestPermalink?: string
}

/**
 * Reads the output of `eas update --json`: one entry per platform, each with
 * its update group and runtime version. Fails loudly on anything else, since a
 * wrong group ID means reviewers open the wrong code.
 */
export function parseEasUpdateJson(text: string): PlatformUpdate[] {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(
      'The update JSON is not valid JSON. Run `eas update` with --json and --non-interactive.',
    )
  }
  if (!Array.isArray(json) || json.length === 0) {
    throw new Error('The update JSON has no updates. Did `eas update` publish anything?')
  }

  const byPlatform = new Map<NativePlatform, PlatformUpdate>()
  for (const entry of json) {
    const { platform, group, runtimeVersion, manifestPermalink } = (entry ?? {}) as Record<
      string,
      unknown
    >
    if (platform !== 'ios' && platform !== 'android') continue
    if (typeof group !== 'string' || typeof runtimeVersion !== 'string') {
      throw new Error(`The ${platform} update is missing its group or runtimeVersion.`)
    }
    byPlatform.set(platform, {
      platform,
      updateGroupId: group,
      runtimeVersion,
      ...(typeof manifestPermalink === 'string' ? { manifestPermalink } : {}),
    })
  }
  if (byPlatform.size === 0) throw new Error('The update JSON has no iOS or Android updates.')
  return (['ios', 'android'] as const).flatMap((p) => byPlatform.get(p) ?? [])
}
