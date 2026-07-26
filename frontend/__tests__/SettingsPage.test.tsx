jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

jest.mock('qrcode.react', () => ({
  QRCodeSVG: () => null,
}));

const refresh = jest.fn();
const mockUser = {
  id: 1,
  username: 'testuser',
  email: 'test@example.com',
  is_active: true,
  totp_enabled: false,
  ical_include_events: true,
  ical_include_tasks: true,
  ical_include_journal: false,
  ical_include_field_dates: false,
  created_at: '2026-04-20T00:00:00Z',
};
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser, refresh }),
}));

jest.mock('react-hot-toast', () => ({
  success: jest.fn(),
  error: jest.fn(),
}));

jest.mock('@/lib/auth', () => ({
  setupTotp: jest.fn(),
  enableTotp: jest.fn(),
  disableTotp: jest.fn(),
  changePassword: jest.fn(),
  listTrustedDevices: jest.fn(),
  revokeTrustedDevice: jest.fn(),
  revokeAllTrustedDevices: jest.fn(),
  getDeviceId: jest.fn(),
}));

jest.mock('@/lib/api', () => ({ get: jest.fn(), patch: jest.fn(), post: jest.fn() }));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '@/lib/api';
import { listTrustedDevices, revokeTrustedDevice, getDeviceId } from '@/lib/auth';
import SettingsPage from '@/app/[locale]/settings/page';

describe('SettingsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockResolvedValue({ data: { token: 'feed-token' } });
    (api.patch as jest.Mock).mockResolvedValue({ data: {} });
  });

  it('salva le preferenze iCal selezionate', async () => {
    render(<SettingsPage />);

    const checkboxes = await screen.findAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[2]);
    fireEvent.click(checkboxes[3]);
    fireEvent.click(screen.getByRole('button', { name: 'exportPrefsSave' }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith('/api/auth/me/calendar-export', {
        ical_include_events: false,
        ical_include_tasks: true,
        ical_include_journal: true,
        ical_include_field_dates: true,
      });
      expect(refresh).toHaveBeenCalled();
    });
  });

  it('non mostra i dispositivi fidati quando il 2FA è disattivo', async () => {
    render(<SettingsPage />);

    await screen.findAllByRole('checkbox');
    expect(screen.queryByText('devicesTitle')).not.toBeInTheDocument();
    expect(listTrustedDevices).not.toHaveBeenCalled();
  });

  describe('con 2FA attivo', () => {
    beforeEach(() => {
      mockUser.totp_enabled = true;
      (getDeviceId as jest.Mock).mockReturnValue(1);
    });
    afterEach(() => {
      mockUser.totp_enabled = false;
    });

    it('elenca i dispositivi fidati e marca quello corrente', async () => {
      (listTrustedDevices as jest.Mock).mockResolvedValue([
        { id: 1, label: 'Firefox su Linux', expires_at: '2026-09-24T00:00:00Z', last_used_at: null, created_at: '2026-07-26T00:00:00Z' },
        { id: 2, label: null, expires_at: '2026-09-01T00:00:00Z', last_used_at: '2026-07-20T00:00:00Z', created_at: '2026-07-01T00:00:00Z' },
      ]);

      render(<SettingsPage />);

      expect(await screen.findByText('Firefox su Linux')).toBeInTheDocument();
      expect(screen.getByText('devicesUnknown')).toBeInTheDocument();
      expect(screen.getByText('devicesCurrent')).toBeInTheDocument();
    });

    it('revoca un dispositivo e lo rimuove dalla lista', async () => {
      (listTrustedDevices as jest.Mock).mockResolvedValue([
        { id: 1, label: 'Firefox su Linux', expires_at: '2026-09-24T00:00:00Z', last_used_at: null, created_at: '2026-07-26T00:00:00Z' },
      ]);
      (revokeTrustedDevice as jest.Mock).mockResolvedValue(undefined);

      render(<SettingsPage />);
      await screen.findByText('Firefox su Linux');

      fireEvent.click(screen.getAllByRole('button', { name: 'devicesRevoke' })[0]);

      await waitFor(() => {
        expect(revokeTrustedDevice).toHaveBeenCalledWith(1);
        expect(screen.queryByText('Firefox su Linux')).not.toBeInTheDocument();
      });
    });

    it('mostra lo stato vuoto quando non ci sono dispositivi', async () => {
      (listTrustedDevices as jest.Mock).mockResolvedValue([]);

      render(<SettingsPage />);

      expect(await screen.findByText('devicesEmpty')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'devicesRevokeAll' })).not.toBeInTheDocument();
    });
  });
});
