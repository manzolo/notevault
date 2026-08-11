import api from './api';
import {
  LoginResponse, PatScope, PersonalAccessToken, PersonalAccessTokenCreated,
  TokenResponse, TotpSetupData, TotpVerifyResponse, TrustedDevice, User,
} from './types';

const DEVICE_TOKEN_KEY = 'device_token';
const DEVICE_ID_KEY = 'device_id';

export function getDeviceToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(DEVICE_TOKEN_KEY);
}

export function getDeviceId(): number | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem(DEVICE_ID_KEY);
  return raw ? Number(raw) : null;
}

/** Forget this browser's trust locally (used after revoking it server-side). */
export function clearDeviceToken(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(DEVICE_TOKEN_KEY);
  localStorage.removeItem(DEVICE_ID_KEY);
}

export async function login(username: string, password: string): Promise<LoginResponse> {
  const response = await api.post<LoginResponse>('/api/auth/login', {
    username,
    password,
    device_token: getDeviceToken(),
  });
  if (!response.data.totp_required && response.data.access_token) {
    if (typeof window !== 'undefined') {
      localStorage.setItem('access_token', response.data.access_token);
      if (response.data.device_id) {
        localStorage.setItem(DEVICE_ID_KEY, String(response.data.device_id));
      }
    }
  }
  return response.data;
}

export async function verifyTotp(
  partialToken: string,
  code: string,
  rememberDevice = false,
): Promise<void> {
  const response = await api.post<TotpVerifyResponse>('/api/auth/totp/verify', {
    partial_token: partialToken,
    code,
    remember_device: rememberDevice,
  });
  if (typeof window !== 'undefined') {
    localStorage.setItem('access_token', response.data.access_token);
    if (response.data.device_token && response.data.device_id) {
      localStorage.setItem(DEVICE_TOKEN_KEY, response.data.device_token);
      localStorage.setItem(DEVICE_ID_KEY, String(response.data.device_id));
    }
  }
}

export async function listTrustedDevices(): Promise<TrustedDevice[]> {
  const response = await api.get<TrustedDevice[]>('/api/auth/me/devices');
  return response.data;
}

export async function revokeTrustedDevice(deviceId: number): Promise<void> {
  await api.delete(`/api/auth/me/devices/${deviceId}`);
  if (getDeviceId() === deviceId) clearDeviceToken();
}

export async function revokeAllTrustedDevices(): Promise<void> {
  await api.delete('/api/auth/me/devices');
  clearDeviceToken();
}

export async function listApiTokens(): Promise<PersonalAccessToken[]> {
  const response = await api.get<PersonalAccessToken[]>('/api/auth/me/tokens');
  return response.data;
}

export async function createApiToken(
  name: string,
  scope: PatScope,
  expiresInDays: 30 | 90 | 365 | null,
): Promise<PersonalAccessTokenCreated> {
  const response = await api.post<PersonalAccessTokenCreated>('/api/auth/me/tokens', {
    name,
    scope,
    expires_in_days: expiresInDays,
  });
  return response.data;
}

export async function revokeApiToken(tokenId: number): Promise<void> {
  await api.delete(`/api/auth/me/tokens/${tokenId}`);
}

export async function revokeAllApiTokens(): Promise<void> {
  await api.delete('/api/auth/me/tokens');
}

export async function setupTotp(): Promise<TotpSetupData> {
  const response = await api.post<TotpSetupData>('/api/auth/totp/setup');
  return response.data;
}

export async function enableTotp(secret: string, code: string): Promise<void> {
  await api.post('/api/auth/totp/enable', { secret, code });
}

export async function disableTotp(password: string): Promise<void> {
  await api.post('/api/auth/totp/disable', { password });
  clearDeviceToken(); // server drops every trusted device along with 2FA
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await api.post('/api/auth/change-password', { current_password: currentPassword, new_password: newPassword });
  clearDeviceToken(); // server revokes every trusted device on password change
}

export async function register(username: string, email: string, password: string): Promise<string> {
  const response = await api.post<TokenResponse>('/api/auth/register', { username, email, password });
  const token = response.data.access_token;
  if (typeof window !== 'undefined') {
    localStorage.setItem('access_token', token);
  }
  return token;
}

export async function getMe(): Promise<User> {
  const response = await api.get<User>('/api/auth/me');
  return response.data;
}

export function logout(): void {
  if (typeof window !== 'undefined') {
    // The device token deliberately survives logout — that is what lets the next
    // login skip the TOTP step. Revoke it from Settings → trusted devices.
    localStorage.removeItem('access_token');
  }
}

export function getToken(): string | null {
  if (typeof window !== 'undefined') {
    return localStorage.getItem('access_token');
  }
  return null;
}

export function isAuthenticated(): boolean {
  return !!getToken();
}
