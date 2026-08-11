jest.mock('@/lib/api', () => ({ get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() }));

import api from '@/lib/api';
import {
  listApiTokens, createApiToken, revokeApiToken, revokeAllApiTokens,
} from '@/lib/auth';

describe('personal access tokens API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('listApiTokens restituisce la lista dei token', async () => {
    const tokens = [{
      id: 1, name: 'script', token_prefix: 'nvp_a1b2c3d4', scope: 'read',
      expires_at: null, last_used_at: null, created_at: '2026-08-11T00:00:00Z',
    }];
    (api.get as jest.Mock).mockResolvedValue({ data: tokens });

    await expect(listApiTokens()).resolves.toEqual(tokens);
    expect(api.get).toHaveBeenCalledWith('/api/auth/me/tokens');
  });

  it('createApiToken invia nome, scope e scadenza', async () => {
    const created = {
      id: 2, name: 'backup', token_prefix: 'nvp_xyz12345', scope: 'read_write',
      expires_at: '2026-11-09T00:00:00Z', last_used_at: null,
      created_at: '2026-08-11T00:00:00Z', token: 'nvp_xyz12345-full-secret',
    };
    (api.post as jest.Mock).mockResolvedValue({ data: created });

    await expect(createApiToken('backup', 'read_write', 90)).resolves.toEqual(created);
    expect(api.post).toHaveBeenCalledWith('/api/auth/me/tokens', {
      name: 'backup', scope: 'read_write', expires_in_days: 90,
    });
  });

  it('createApiToken invia null per un token senza scadenza', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: {} });

    await createApiToken('forever', 'read', null);

    expect(api.post).toHaveBeenCalledWith('/api/auth/me/tokens', {
      name: 'forever', scope: 'read', expires_in_days: null,
    });
  });

  it('revokeApiToken cancella il token per id', async () => {
    (api.delete as jest.Mock).mockResolvedValue({});

    await revokeApiToken(5);

    expect(api.delete).toHaveBeenCalledWith('/api/auth/me/tokens/5');
  });

  it('revokeAllApiTokens cancella tutti i token', async () => {
    (api.delete as jest.Mock).mockResolvedValue({});

    await revokeAllApiTokens();

    expect(api.delete).toHaveBeenCalledWith('/api/auth/me/tokens');
  });
});
