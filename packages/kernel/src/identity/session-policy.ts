export const hasActiveTotp = `EXISTS (SELECT 1 FROM core.auth_identities a WHERE a.user_id = u.id AND a.provider = 'totp'
                          AND COALESCE(a.data->>'state', 'active') = 'active')`
