import { describe, expect, it } from 'vitest'
import {
  checkExpoEnvironment,
  isProduction,
  manifestFromMultipart,
  parseEnvironment,
  parseSeedHookHost,
  profileEnvironment,
  profileMismatches,
  seedHookUrlFromManifest,
} from './environment.js'

describe('inputs', () => {
  it('takes environment names and refuses anything else', () => {
    expect(parseEnvironment('')).toBeUndefined()
    expect(parseEnvironment(' preview ')).toBe('preview')
    expect(() => parseEnvironment('stage; rm -rf')).toThrow('environment name')
  })

  it('treats production and prod as production', () => {
    expect(isProduction('production')).toBe(true)
    expect(isProduction('Prod')).toBe(true)
    expect(isProduction('preview')).toBe(false)
    expect(isProduction('production-like')).toBe(false)
    expect(isProduction(undefined)).toBe(false)
  })

  it('reads the seed hook host as a host or a URL', () => {
    expect(parseSeedHookHost('')).toBeUndefined()
    expect(parseSeedHookHost('API.staging.acme.com')).toBe('api.staging.acme.com')
    expect(parseSeedHookHost('https://api.staging.acme.com/seed')).toBe('api.staging.acme.com')
  })
})

describe('the published manifest', () => {
  const boundary = '-----ExpoManifestBoundary-AaHnQ'
  const manifest = {
    id: 'u1',
    extra: {
      expoClient: {
        extra: { tapthrough: { enabled: true, seedHookUrl: 'https://stage.acme.com/api/seed' } },
      },
    },
  }
  const body = [
    `--${boundary}`,
    'Content-Disposition: form-data; name="manifest"',
    'Content-Type: application/json',
    '',
    JSON.stringify(manifest),
    `--${boundary}`,
    'Content-Disposition: form-data; name="extensions"',
    'Content-Type: application/json',
    '',
    '{"assetRequestHeaders":{}}',
    `--${boundary}--`,
  ].join('\r\n')

  it('reads the manifest part and its seed hook', () => {
    const parsed = manifestFromMultipart(body, `multipart/mixed; boundary=${boundary}`)
    expect(seedHookUrlFromManifest(parsed)).toBe('https://stage.acme.com/api/seed')
  })

  it('has no seed hook when the config plugin set none', () => {
    expect(seedHookUrlFromManifest({ extra: { expoClient: { extra: {} } } })).toBeUndefined()
  })

  it('fails on anything but a multipart manifest', () => {
    expect(() => manifestFromMultipart('{}', 'application/json')).toThrow('not a multipart')
    expect(() =>
      manifestFromMultipart(
        body.replace('"manifest"', '"other"'),
        `multipart/mixed; boundary=${boundary}`,
      ),
    ).toThrow('no manifest part')
  })
})

describe('checkExpoEnvironment', () => {
  const stage = 'https://stage.acme.com/api/seed'

  it('passes a staging update with the expected seed hook', () => {
    expect(
      checkExpoEnvironment({
        environment: 'preview',
        seedHookHost: 'stage.acme.com',
        updates: [{ platform: 'ios', seedHookUrl: stage }],
      }),
    ).toEqual({ errors: [], warnings: [] })
  })

  it('stops a production update that would seed', () => {
    const { errors } = checkExpoEnvironment({
      environment: 'production',
      seedHookHost: undefined,
      updates: [{ platform: 'ios', seedHookUrl: 'https://api.acme.com/seed' }],
    })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('would create test users there')
  })

  it('lets production through when nothing is seeded', () => {
    expect(
      checkExpoEnvironment({
        environment: 'production',
        seedHookHost: undefined,
        updates: [{ platform: 'android', seedHookUrl: undefined }],
      }).errors,
    ).toEqual([])
  })

  it('stops a seed hook on the wrong host, naming the flag to fix', () => {
    const { errors } = checkExpoEnvironment({
      environment: 'preview',
      seedHookHost: 'stage.acme.com',
      updates: [{ platform: 'android', seedHookUrl: 'https://api.acme.com/seed' }],
    })
    expect(errors[0]).toContain('is on api.acme.com, not stage.acme.com')
    expect(errors[0]).toContain('--environment preview')
  })

  it('warns when the expected seed hook is missing', () => {
    const result = checkExpoEnvironment({
      environment: 'preview',
      seedHookHost: 'stage.acme.com',
      updates: [{ platform: 'ios', seedHookUrl: undefined }],
    })
    expect(result.errors).toEqual([])
    expect(result.warnings[0]).toContain('no seed hook')
  })

  it('fails closed when the manifest could not be read and a check depends on it', () => {
    const unread = [{ platform: 'ios', seedHookUrl: null }]
    expect(
      checkExpoEnvironment({ environment: 'prod', seedHookHost: undefined, updates: unread })
        .errors,
    ).toHaveLength(1)
    expect(
      checkExpoEnvironment({ environment: 'preview', seedHookHost: undefined, updates: unread }),
    ).toEqual({ errors: [], warnings: [] })
  })
})

describe('build profiles', () => {
  const easJson = {
    build: {
      base: { environment: 'production' },
      development: { developmentClient: true, environment: 'preview' },
      'development-simulator': { extends: 'development', ios: { simulator: true } },
      adhoc: { extends: 'base' },
      plain: {},
    },
  }

  it('follows extends to the environment a profile builds with', () => {
    expect(profileEnvironment(easJson, 'development-simulator')).toBe('preview')
    expect(profileEnvironment(easJson, 'adhoc')).toBe('production')
    expect(profileEnvironment(easJson, 'plain')).toBeUndefined()
    expect(profileEnvironment(null, 'development')).toBeUndefined()
  })

  it('flags only profiles that set a different environment', () => {
    expect(profileMismatches(easJson, ['development', 'plain'], 'preview')).toEqual([])
    expect(profileMismatches(easJson, ['adhoc'], 'preview')[0]).toContain(
      '"environment": "preview"',
    )
    expect(profileMismatches(easJson, ['adhoc'], undefined)).toEqual([])
  })

  it('survives a loop in extends', () => {
    expect(profileEnvironment({ build: { a: { extends: 'b' }, b: { extends: 'a' } } }, 'a')).toBe(
      undefined,
    )
  })
})
