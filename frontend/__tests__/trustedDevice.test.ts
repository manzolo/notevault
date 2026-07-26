jest.mock('@/lib/api', () => ({ get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() }));

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
  };
})();

Object.defineProperty(window, 'localStorage', { value: localStorageMock });

import api from '@/lib/api';
import {
  login, verifyTotp, logout, changePassword, disableTotp,
  getDeviceToken, getDeviceId, clearDeviceToken,
  listTrustedDevices, revokeTrustedDevice, revokeAllTrustedDevices,
} from '@/lib/auth';

describe('trusted device token', () => {
  beforeEach(() => {
    localStorageMock.clear();
    jest.clearAllMocks();
  });

  it('login sends the stored device token', async () => {
    localStorage.setItem('device_token', 'dev-abc');
    (api.post as jest.Mock).mockResolvedValue({
      data: { access_token: 'jwt', token_type: 'bearer', totp_required: false, partial_token: null, device_id: 3 },
    });

    await login('bob', 'pw');

    expect(api.post).toHaveBeenCalledWith('/api/auth/login', {
      username: 'bob', password: 'pw', device_token: 'dev-abc',
    });
  });

  it('login sends null when no device is remembered', async () => {
    (api.post as jest.Mock).mockResolvedValue({
      data: { access_token: 'jwt', token_type: 'bearer', totp_required: false, partial_token: null },
    });

    await login('bob', 'pw');

    expect(api.post).toHaveBeenCalledWith('/api/auth/login', {
      username: 'bob', password: 'pw', device_token: null,
    });
  });

  it('login records the device id returned when the trusted device was accepted', async () => {
    localStorage.setItem('device_token', 'dev-abc');
    (api.post as jest.Mock).mockResolvedValue({
      data: { access_token: 'jwt', token_type: 'bearer', totp_required: false, partial_token: null, device_id: 42 },
    });

    await login('bob', 'pw');

    expect(getDeviceId()).toBe(42);
  });

  it('verifyTotp forwards remember_device and stores the issued token', async () => {
    (api.post as jest.Mock).mockResolvedValue({
      data: { access_token: 'jwt', token_type: 'bearer', device_token: 'dev-xyz', device_id: 7 },
    });

    await verifyTotp('partial', '123456', true);

    expect(api.post).toHaveBeenCalledWith('/api/auth/totp/verify', {
      partial_token: 'partial', code: '123456', remember_device: true,
    });
    expect(getDeviceToken()).toBe('dev-xyz');
    expect(getDeviceId()).toBe(7);
  });

  it('verifyTotp without remember stores no device token', async () => {
    (api.post as jest.Mock).mockResolvedValue({
      data: { access_token: 'jwt', token_type: 'bearer', device_token: null, device_id: null },
    });

    await verifyTotp('partial', '123456');

    expect(api.post).toHaveBeenCalledWith('/api/auth/totp/verify', {
      partial_token: 'partial', code: '123456', remember_device: false,
    });
    expect(getDeviceToken()).toBeNull();
  });

  it('logout keeps the device token so the next login can skip TOTP', () => {
    localStorage.setItem('access_token', 'jwt');
    localStorage.setItem('device_token', 'dev-xyz');

    logout();

    expect(localStorage.getItem('access_token')).toBeNull();
    expect(getDeviceToken()).toBe('dev-xyz');
  });

  it('clearDeviceToken drops both token and id', () => {
    localStorage.setItem('device_token', 'dev-xyz');
    localStorage.setItem('device_id', '7');

    clearDeviceToken();

    expect(getDeviceToken()).toBeNull();
    expect(getDeviceId()).toBeNull();
  });
});

describe('trusted device management', () => {
  beforeEach(() => {
    localStorageMock.clear();
    jest.clearAllMocks();
  });

  it('listTrustedDevices returns the device list', async () => {
    const devices = [{ id: 1, label: 'Firefox', expires_at: '2026-09-01T00:00:00Z', last_used_at: null, created_at: '2026-07-01T00:00:00Z' }];
    (api.get as jest.Mock).mockResolvedValue({ data: devices });

    await expect(listTrustedDevices()).resolves.toEqual(devices);
    expect(api.get).toHaveBeenCalledWith('/api/auth/me/devices');
  });

  it('revoking the current device clears the local token', async () => {
    localStorage.setItem('device_token', 'dev-xyz');
    localStorage.setItem('device_id', '7');
    (api.delete as jest.Mock).mockResolvedValue({});

    await revokeTrustedDevice(7);

    expect(api.delete).toHaveBeenCalledWith('/api/auth/me/devices/7');
    expect(getDeviceToken()).toBeNull();
  });

  it('revoking another device keeps the local token', async () => {
    localStorage.setItem('device_token', 'dev-xyz');
    localStorage.setItem('device_id', '7');
    (api.delete as jest.Mock).mockResolvedValue({});

    await revokeTrustedDevice(9);

    expect(getDeviceToken()).toBe('dev-xyz');
  });

  it('revokeAllTrustedDevices clears the local token', async () => {
    localStorage.setItem('device_token', 'dev-xyz');
    (api.delete as jest.Mock).mockResolvedValue({});

    await revokeAllTrustedDevices();

    expect(api.delete).toHaveBeenCalledWith('/api/auth/me/devices');
    expect(getDeviceToken()).toBeNull();
  });

  it('changePassword clears the local device token (server revokes them)', async () => {
    localStorage.setItem('device_token', 'dev-xyz');
    (api.post as jest.Mock).mockResolvedValue({});

    await changePassword('old', 'newpassword123');

    expect(getDeviceToken()).toBeNull();
  });

  it('disableTotp clears the local device token', async () => {
    localStorage.setItem('device_token', 'dev-xyz');
    (api.post as jest.Mock).mockResolvedValue({});

    await disableTotp('pw');

    expect(getDeviceToken()).toBeNull();
  });
});
