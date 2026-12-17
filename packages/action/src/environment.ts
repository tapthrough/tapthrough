/**
 * Which environment a PR runs against, and the checks that keep test data out of
 * production. On Expo the environment is whatever `eas update --environment` used;
 * the update's manifest carries the app config it was published with, so the seed
 * hook it names is the one reviewers' phones will call.
 */

/** `production` and `prod`, any case: links may open screens there, never seed. */
export function isProduction(environment: string | undefined): boolean {
  return /^prod(uction)?$/i.test(environment?.trim() ?? '')
}

/** `environment` as given, or undefined; rejects what can't be an environment name. */
export function parseEnvironment(value: string): string | undefined {
  const name = value.trim()
  if (!name) return undefined
  if (!/^[\w.-]{1,64}$/.test(name)) {
    throw new Error(
      '`environment` must be an environment name such as `preview`: letters, digits, `.`, `_` or `-`.',
    )
  }
  return name
}

/** `api.staging.acme.com` from `seed-hook-host`, also accepting a URL. */
export function parseSeedHookHost(value: string): string | undefined {
  const raw = value.trim()
  if (!raw) return undefined
  try {
    return new URL(raw.includes('://') ? raw : `https://${raw}`).host.toLowerCase()
  } catch {
    throw new Error('`seed-hook-host` must be a host such as `api.staging.acme.com`.')
  }
}

/**
 * The JSON part named `manifest` of an EAS Update manifest response
 * (`multipart/mixed`, per the Expo Updates protocol).
 */
export function manifestFromMultipart(body: string, contentType: string): unknown {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1]
  if (!boundary) throw new Error('The update manifest is not a multipart response.')
  for (const part of body.split(`--${boundary}`)) {
    const split = part.indexOf('\r\n\r\n') >= 0 ? '\r\n\r\n' : '\n\n'
    const end = part.indexOf(split)
    if (end < 0) continue
    const headers = part.slice(0, end)
    if (!/name="manifest"/i.test(headers)) continue
    return JSON.parse(part.slice(end + split.length).trim())
  }
  throw new Error('The update manifest response has no manifest part.')
}

/** The seed hook URL the config plugin wrote into the published app config, if any. */
export function seedHookUrlFromManifest(manifest: unknown): string | undefined {
  const m = manifest as {
    extra?: { expoClient?: { extra?: { tapthrough?: { seedHookUrl?: unknown } } } }
  }
  const url = m?.extra?.expoClient?.extra?.tapthrough?.seedHookUrl
  return typeof url === 'string' && url ? url : undefined
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return url
  }
}

export interface PublishedUpdate {
  platform: string
  /** Undefined when the update has no seed hook; null when its manifest couldn't be read. */
  seedHookUrl: string | undefined | null
}

/**
 * What's wrong with publishing these updates for this environment. Errors stop
 * the run before any link is posted; warnings are only printed.
 */
export function checkExpoEnvironment(input: {
  environment: string | undefined
  seedHookHost: string | undefined
  updates: PublishedUpdate[]
}): { errors: string[]; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const production = isProduction(input.environment)
  for (const { platform, seedHookUrl } of input.updates) {
    if (seedHookUrl === null) {
      if (production || input.seedHookHost) {
        errors.push(
          `${platform}: couldn't read the published update's config, so its seed hook can't be checked.`,
        )
      }
      continue
    }
    if (production && seedHookUrl) {
      errors.push(
        `${platform}: this PR was published with the ${input.environment} environment, and its seed hook (${hostOf(seedHookUrl)}) would create test users there. Publish PRs with \`eas update --environment preview\` (or your staging environment), or leave \`seedHookUrl\` out of production's config so links only open screens.`,
      )
      continue
    }
    if (!input.seedHookHost) continue
    if (!seedHookUrl) {
      warnings.push(
        `${platform}: the published update has no seed hook, so links open screens without test data. Expected one on ${input.seedHookHost}.`,
      )
    } else if (hostOf(seedHookUrl) !== input.seedHookHost) {
      errors.push(
        `${platform}: the published update's seed hook is on ${hostOf(seedHookUrl)}, not ${input.seedHookHost}. Was \`eas update\` run with \`--environment ${input.environment ?? 'preview'}\`?`,
      )
    }
  }
  return { errors, warnings }
}

interface EasJsonProfile {
  extends?: unknown
  environment?: unknown
}

/** The EAS environment a build profile sets, following `extends`; undefined when none does. */
export function profileEnvironment(easJson: unknown, profile: string): string | undefined {
  const profiles = (easJson as { build?: Record<string, EasJsonProfile> } | null)?.build ?? {}
  const seen = new Set<string>()
  let name: string | undefined = profile
  while (name && !seen.has(name)) {
    seen.add(name)
    const entry: EasJsonProfile | undefined = profiles[name]
    if (!entry) return undefined
    if (typeof entry.environment === 'string') return entry.environment
    name = typeof entry.extends === 'string' ? entry.extends : undefined
  }
  return undefined
}

/** Build profiles that explicitly build for some other environment than the PR's. */
export function profileMismatches(
  easJson: unknown,
  profiles: string[],
  environment: string | undefined,
): string[] {
  if (!environment) return []
  return profiles.flatMap((profile) => {
    const set = profileEnvironment(easJson, profile)
    return set && set !== environment
      ? [
          `The \`${profile}\` build profile builds with the ${set} environment, but this PR's update uses ${environment}. Native config that differs by environment comes from the build; set \`"environment": "${environment}"\` on the profile in eas.json.`,
        ]
      : []
  })
}
