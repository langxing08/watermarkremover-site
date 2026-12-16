-- Google sign-in state carries an OIDC nonce (replay protection). The 0002
-- oauth_states table predates it, so the column is added here for the
-- databases that already applied 0002.
ALTER TABLE oauth_states ADD COLUMN nonce TEXT;
