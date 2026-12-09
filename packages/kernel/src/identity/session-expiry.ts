export const maximumManagementSessionHours = 168

// These expressions refer to a core.sessions row aliased as s.
export const managementSessionDeadline = `s.created_at + INTERVAL '${maximumManagementSessionHours} hours'`
export const managementSessionExpiry = `LEAST(s.expires_at, ${managementSessionDeadline})`
