import { z } from 'zod'

export const ChannelPermissionSchema = z.object({
  channels: z.array(z.string()).min(1),
  canPublish: z.boolean().default(false),
  canSubscribe: z.boolean().default(true),
})

export const JwtClaimsSchema = z.object({
  userId: z.string(),
  permissions: z.array(ChannelPermissionSchema).default([]),
  exp: z.number().optional(),
  iat: z.number().optional(),
})

export type ChannelPermission = z.infer<typeof ChannelPermissionSchema>
export type JwtClaims = z.infer<typeof JwtClaimsSchema>

export function hasChannelPermission(claims: JwtClaims, channel: string, action: 'publish' | 'subscribe'): boolean {
  if (!claims.permissions || claims.permissions.length === 0) {
    return true
  }

  for (const perm of claims.permissions) {
    if (perm.channels.includes(channel)) {
      if (action === 'publish') {
        return perm.canPublish
      }
      if (action === 'subscribe') {
        return perm.canSubscribe
      }
    }
  }

  return false
}

export function createPermissionResponse(claims: JwtClaims) {
  return {
    channels: claims.permissions.flatMap((p) => p.channels),
    canPublish: claims.permissions.some((p) => p.canPublish),
    canSubscribe: claims.permissions.some((p) => p.canSubscribe),
  }
}
