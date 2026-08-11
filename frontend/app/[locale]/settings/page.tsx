'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import toast from 'react-hot-toast';
import { useAuth } from '@/hooks/useAuth';
import {
  setupTotp, enableTotp, disableTotp, changePassword,
  listTrustedDevices, revokeTrustedDevice, revokeAllTrustedDevices, getDeviceId,
  listApiTokens, createApiToken, revokeApiToken, revokeAllApiTokens,
} from '@/lib/auth';
import Button from '@/components/common/Button';
import Input from '@/components/common/Input';
import api from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { PatScope, PersonalAccessToken, TrustedDevice } from '@/lib/types';

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev';

type SetupState = 'idle' | 'pending' | 'done';

export default function SettingsPage() {
  const t = useTranslations('settings');
  const { user, refresh } = useAuth();

  // Setup flow state
  const [setupState, setSetupState] = useState<SetupState>('idle');
  const [setupSecret, setSetupSecret] = useState('');
  const [setupUri, setSetupUri] = useState('');
  const [enableCode, setEnableCode] = useState('');
  const [enableLoading, setEnableLoading] = useState(false);

  // Disable flow state
  const [showDisable, setShowDisable] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableLoading, setDisableLoading] = useState(false);

  // Calendar export state
  const [exportLoading, setExportLoading] = useState(false);
  const [calendarPrefsSaving, setCalendarPrefsSaving] = useState(false);
  const [icalIncludeEvents, setIcalIncludeEvents] = useState(true);
  const [icalIncludeTasks, setIcalIncludeTasks] = useState(true);
  const [icalIncludeJournal, setIcalIncludeJournal] = useState(false);
  const [icalIncludeFieldDates, setIcalIncludeFieldDates] = useState(false);

  // Calendar feed URL state
  const [feedToken, setFeedToken] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedRegenerating, setFeedRegenerating] = useState(false);
  const [feedCopied, setFeedCopied] = useState(false);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changePasswordLoading, setChangePasswordLoading] = useState(false);

  // Trusted devices state
  const [devices, setDevices] = useState<TrustedDevice[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<number | null>(null);

  // Personal access tokens state
  const [tokens, setTokens] = useState<PersonalAccessToken[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [tokenRevokingId, setTokenRevokingId] = useState<number | null>(null);
  const [showTokenForm, setShowTokenForm] = useState(false);
  const [newTokenName, setNewTokenName] = useState('');
  const [newTokenScope, setNewTokenScope] = useState<PatScope>('read');
  const [newTokenExpiry, setNewTokenExpiry] = useState<'30' | '90' | '365' | 'never'>('90');
  const [creatingToken, setCreatingToken] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);

  // Notification settings state
  const [telegramChatId, setTelegramChatId] = useState('');
  const [notificationEmail, setNotificationEmail] = useState('');
  const [notifSaving, setNotifSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    setTelegramChatId(user.telegram_chat_id ?? '');
    setNotificationEmail(user.notification_email ?? '');
    setIcalIncludeEvents(user.ical_include_events ?? true);
    setIcalIncludeTasks(user.ical_include_tasks ?? true);
    setIcalIncludeJournal(user.ical_include_journal ?? false);
    setIcalIncludeFieldDates(user.ical_include_field_dates ?? false);
  }, [user?.id]);

  const handleSetup = async () => {
    try {
      const data = await setupTotp();
      setSetupSecret(data.secret);
      setSetupUri(data.otpauth_url);
      setSetupState('pending');
    } catch {
      toast.error(t('setupFailed'));
    }
  };

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnableLoading(true);
    try {
      await enableTotp(setupSecret, enableCode);
      await refresh();
      setSetupState('done');
      setEnableCode('');
      toast.success(t('enabledSuccess'));
    } catch {
      toast.error(t('invalidCode'));
    } finally {
      setEnableLoading(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setDisableLoading(true);
    try {
      await disableTotp(disablePassword);
      await refresh();
      setShowDisable(false);
      setDisablePassword('');
      setDevices([]);
      toast.success(t('disabledSuccess'));
    } catch {
      toast.error(t('invalidPassword'));
    } finally {
      setDisableLoading(false);
    }
  };

  // ── Trusted devices ──
  useEffect(() => {
    if (!user?.totp_enabled) {
      setDevices([]);
      return;
    }
    setDevicesLoading(true);
    listTrustedDevices()
      .then(setDevices)
      .catch(() => toast.error(t('devicesError')))
      .finally(() => setDevicesLoading(false));
  }, [user?.id, user?.totp_enabled]);

  const handleRevokeDevice = async (deviceId: number) => {
    setRevokingId(deviceId);
    try {
      await revokeTrustedDevice(deviceId);
      setDevices((prev) => prev.filter((d) => d.id !== deviceId));
      toast.success(t('deviceRevoked'));
    } catch {
      toast.error(t('devicesError'));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAllDevices = async () => {
    setRevokingId(-1);
    try {
      await revokeAllTrustedDevices();
      setDevices([]);
      toast.success(t('devicesRevokedAll'));
    } catch {
      toast.error(t('devicesError'));
    } finally {
      setRevokingId(null);
    }
  };

  // ── Personal access tokens ──
  useEffect(() => {
    if (!user) return;
    setTokensLoading(true);
    listApiTokens()
      .then(setTokens)
      .catch(() => toast.error(t('tokensError')))
      .finally(() => setTokensLoading(false));
  }, [user?.id]);

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingToken(true);
    try {
      const created = await createApiToken(
        newTokenName.trim(),
        newTokenScope,
        newTokenExpiry === 'never' ? null : (Number(newTokenExpiry) as 30 | 90 | 365),
      );
      const { token, ...metadata } = created;
      setTokens((prev) => [metadata, ...prev]);
      setCreatedToken(token);
      setShowTokenForm(false);
      setNewTokenName('');
      setNewTokenScope('read');
      setNewTokenExpiry('90');
      toast.success(t('tokenCreated'));
    } catch (err: any) {
      toast.error(err?.response?.status === 409 ? t('tokensLimitReached') : t('tokensCreateError'));
    } finally {
      setCreatingToken(false);
    }
  };

  const handleCopyCreatedToken = async () => {
    if (!createdToken) return;
    try {
      await navigator.clipboard.writeText(createdToken);
    } catch {
      // Fallback for HTTP / non-secure contexts where clipboard API is unavailable
      const ta = document.createElement('textarea');
      ta.value = createdToken;
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setTokenCopied(true);
    setTimeout(() => setTokenCopied(false), 2000);
  };

  const handleRevokeToken = async (tokenId: number) => {
    setTokenRevokingId(tokenId);
    try {
      await revokeApiToken(tokenId);
      setTokens((prev) => prev.filter((tk) => tk.id !== tokenId));
      toast.success(t('tokenRevoked'));
    } catch {
      toast.error(t('tokensRevokeError'));
    } finally {
      setTokenRevokingId(null);
    }
  };

  const handleRevokeAllTokens = async () => {
    setTokenRevokingId(-1);
    try {
      await revokeAllApiTokens();
      setTokens([]);
      toast.success(t('tokensRevokedAll'));
    } catch {
      toast.error(t('tokensRevokeError'));
    } finally {
      setTokenRevokingId(null);
    }
  };

  const feedUrl = feedToken
    ? `${process.env.NEXT_PUBLIC_API_URL || (typeof window !== 'undefined' ? window.location.origin : '')}/api/events/feed/${feedToken}/calendar.ics`
    : null;

  useEffect(() => {
    if (!user) return;
    setFeedLoading(true);
    api.get<{ token: string }>('/api/events/feed-token')
      .then((r) => setFeedToken(r.data.token))
      .catch(() => toast.error(t('feedError')))
      .finally(() => setFeedLoading(false));
  }, [user]);

  const handleCopyFeedUrl = async () => {
    if (!feedUrl) return;
    try {
      await navigator.clipboard.writeText(feedUrl);
    } catch {
      // Fallback for HTTP / non-secure contexts where clipboard API is unavailable
      const ta = document.createElement('textarea');
      ta.value = feedUrl;
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setFeedCopied(true);
    setTimeout(() => setFeedCopied(false), 2000);
  };

  const handleRegenerateFeed = async () => {
    if (!confirm(t('feedRegenerateConfirm'))) return;
    setFeedRegenerating(true);
    try {
      const r = await api.post<{ token: string }>('/api/events/feed-token/regenerate');
      setFeedToken(r.data.token);
    } catch {
      toast.error(t('feedError'));
    } finally {
      setFeedRegenerating(false);
    }
  };

  const handleExportCalendar = async () => {
    setExportLoading(true);
    try {
      const response = await api.get('/api/events/export/calendar.ics', { responseType: 'blob' });
      const blob = new Blob([response.data], { type: 'text/calendar' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'notevault-calendar.ics';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      toast.error(t('exportFailed'));
    } finally {
      setExportLoading(false);
    }
  };

  const handleSaveCalendarExport = async () => {
    setCalendarPrefsSaving(true);
    try {
      await api.patch('/api/auth/me/calendar-export', {
        ical_include_events: icalIncludeEvents,
        ical_include_tasks: icalIncludeTasks,
        ical_include_journal: icalIncludeJournal,
        ical_include_field_dates: icalIncludeFieldDates,
      });
      await refresh();
      toast.success(t('exportPrefsSaved'));
    } catch {
      toast.error(t('exportPrefsFailed'));
    } finally {
      setCalendarPrefsSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmNewPassword) {
      toast.error(t('passwordMismatch'));
      return;
    }
    if (newPassword.length < 8) {
      toast.error(t('passwordTooShort'));
      return;
    }
    setChangePasswordLoading(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      toast.success(t('changePasswordSuccess'));
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      toast.error(detail === 'Invalid current password' ? t('invalidPassword') : t('changePasswordFailed'));
    } finally {
      setChangePasswordLoading(false);
    }
  };

  const handleSaveNotifications = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotifSaving(true);
    try {
      await api.patch('/api/auth/me/notifications', {
        telegram_chat_id: telegramChatId.trim() || null,
        notification_email: notificationEmail.trim() || null,
      });
      await refresh();
      toast.success(t('notifSaved'));
    } catch {
      toast.error(t('notifSaveFailed'));
    } finally {
      setNotifSaving(false);
    }
  };

  if (!user) return null;

  return (
    <div className="max-w-2xl mx-auto py-8 px-4">
      <h1 className="text-2xl font-bold mb-8">{t('title')}</h1>

      {/* ── Change password section ── */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 mb-6">
        <div className="mb-4">
          <h2 className="text-lg font-semibold">{t('changePasswordTitle')}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{t('changePasswordDesc')}</p>
        </div>
        <form onSubmit={handleChangePassword} className="space-y-3 max-w-sm">
          <Input
            label={t('currentPassword')}
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
            autoComplete="current-password"
          />
          <Input
            label={t('newPassword')}
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            autoComplete="new-password"
          />
          <Input
            label={t('confirmNewPassword')}
            type="password"
            value={confirmNewPassword}
            onChange={(e) => setConfirmNewPassword(e.target.value)}
            required
            autoComplete="new-password"
          />
          <Button variant="secondary" type="submit" loading={changePasswordLoading}>
            {t('changePassword')}
          </Button>
        </form>
      </div>

      {/* ── Calendar Export section ── */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 mb-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t('exportTitle')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{t('exportDesc')}</p>
          </div>
          <Button variant="secondary" onClick={handleExportCalendar} loading={exportLoading}>
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4 mr-1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            {t('exportButton')}
          </Button>
        </div>
        <div className="mt-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">{t('exportPrefsTitle')}</h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{t('exportPrefsDesc')}</p>
          </div>
          {[
            { label: t('exportIncludeEvents'), hint: t('exportIncludeEventsHint'), value: icalIncludeEvents, setValue: setIcalIncludeEvents },
            { label: t('exportIncludeTasks'), hint: t('exportIncludeTasksHint'), value: icalIncludeTasks, setValue: setIcalIncludeTasks },
            { label: t('exportIncludeJournal'), hint: t('exportIncludeJournalHint'), value: icalIncludeJournal, setValue: setIcalIncludeJournal },
            { label: t('exportIncludeFieldDates'), hint: t('exportIncludeFieldDatesHint'), value: icalIncludeFieldDates, setValue: setIcalIncludeFieldDates },
          ].map(({ label, hint, value, setValue }) => (
            <label
              key={label}
              className="flex items-start justify-between gap-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/30 cursor-pointer group"
            >
              <div>
                <div className="text-sm font-medium text-gray-800 dark:text-gray-100">{label}</div>
                <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</div>
              </div>
              <span className="inline-flex items-center gap-2 mt-0.5">
                <input
                  type="checkbox"
                  className="sr-only peer"
                  checked={value}
                  onChange={(e) => setValue(e.target.checked)}
                />
                <span className="relative inline-flex h-5 w-9 shrink-0 rounded-full border border-gray-300 dark:border-gray-600 bg-gray-200 dark:bg-gray-700 transition-colors duration-200 peer-checked:bg-indigo-500 peer-checked:border-indigo-500 after:absolute after:top-0.5 after:left-0.5 after:h-3.5 after:w-3.5 after:rounded-full after:bg-white after:shadow after:transition-transform after:duration-200 peer-checked:after:translate-x-4" />
              </span>
            </label>
          ))}
          <div className="flex justify-end">
            <Button variant="secondary" onClick={handleSaveCalendarExport} loading={calendarPrefsSaving}>
              {t('exportPrefsSave')}
            </Button>
          </div>
        </div>
      </div>

      {/* ── Calendar Subscription URL section ── */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 mb-6">
        <div className="mb-3">
          <h2 className="text-lg font-semibold">{t('feedTitle')}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{t('feedDesc')}</p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">{t('feedPrefsHint')}</p>
        </div>
        {feedLoading ? (
          <p className="text-sm text-gray-400">{t('feedLoading')}</p>
        ) : feedUrl ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={feedUrl}
                className="flex-1 text-xs font-mono bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg px-3 py-2 text-gray-700 dark:text-gray-200 select-all min-w-0"
                onFocus={(e) => e.target.select()}
              />
              <Button variant="secondary" onClick={handleCopyFeedUrl}>
                {feedCopied ? t('feedCopied') : t('feedCopy')}
              </Button>
            </div>
            <div>
              <Button variant="ghost" onClick={handleRegenerateFeed} loading={feedRegenerating}>
                {t('feedRegenerate')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {/* ── Notification settings section ── */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 mb-6">
        <div className="mb-4">
          <h2 className="text-lg font-semibold">{t('notifTitle')}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{t('notifDesc')}</p>
        </div>
        <form onSubmit={handleSaveNotifications} className="space-y-4 max-w-sm">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('telegramChatId')}
            </label>
            <input
              type="text"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              placeholder="123456789"
              className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
            />
            <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">{t('telegramHint')}</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('notifEmail')}
            </label>
            <input
              type="email"
              value={notificationEmail}
              onChange={(e) => setNotificationEmail(e.target.value)}
              placeholder={user.email}
              className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
            />
            <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">{t('notifEmailHint')}</p>
          </div>
          <Button variant="secondary" type="submit" loading={notifSaving}>
            {t('notifSave')}
          </Button>
        </form>
      </div>

      {/* ── TOTP section ── */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-semibold">{t('totpTitle')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{t('totpDesc')}</p>
          </div>
          <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${
            user.totp_enabled
              ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
              : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400'
          }`}>
            {user.totp_enabled ? t('enabled') : t('disabled')}
          </span>
        </div>

        {/* ── TOTP not enabled ── */}
        {!user.totp_enabled && (
          <>
            {setupState === 'idle' && (
              <Button variant="secondary" onClick={handleSetup}>
                {t('setupTotp')}
              </Button>
            )}

            {setupState === 'pending' && (
              <div className="space-y-4">
                <p className="text-sm text-gray-600 dark:text-gray-300">{t('scanQr')}</p>
                <div className="flex justify-center p-4 bg-white rounded-lg border border-gray-200 w-fit">
                  <QRCodeSVG value={setupUri} size={180} />
                </div>
                <details className="text-sm">
                  <summary className="cursor-pointer text-gray-500 hover:text-gray-700 dark:hover:text-gray-300">
                    {t('manualEntry')}
                  </summary>
                  <code className="block mt-2 p-2 bg-gray-100 dark:bg-gray-700 rounded text-xs break-all select-all">
                    {setupSecret}
                  </code>
                </details>
                <form onSubmit={handleEnable} className="space-y-3 pt-2 border-t border-gray-100 dark:border-gray-700">
                  <Input
                    label={t('verifyCode')}
                    value={enableCode}
                    onChange={(e) => setEnableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    required
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    placeholder="000000"
                    autoComplete="one-time-code"
                  />
                  <div className="flex gap-2">
                    <Button variant="secondary" type="submit" loading={enableLoading}>
                      {t('activate')}
                    </Button>
                    <Button variant="secondary" type="button" onClick={() => setSetupState('idle')}>
                      {t('cancel')}
                    </Button>
                  </div>
                </form>
              </div>
            )}
          </>
        )}

        {/* ── TOTP enabled ── */}
        {user.totp_enabled && (
          <>
            {!showDisable ? (
              <Button variant="danger" onClick={() => setShowDisable(true)}>
                {t('disableTotp')}
              </Button>
            ) : (
              <form onSubmit={handleDisable} className="space-y-3">
                <p className="text-sm text-gray-600 dark:text-gray-300">{t('confirmDisable')}</p>
                <Input
                  label={t('currentPassword')}
                  type="password"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
                <div className="flex gap-2">
                  <Button type="submit" variant="danger" loading={disableLoading}>
                    {t('disableTotp')}
                  </Button>
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => { setShowDisable(false); setDisablePassword(''); }}
                  >
                    {t('cancel')}
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </div>

      {/* ── Trusted devices ── */}
      {user.totp_enabled && (
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 mt-6">
          <div className="flex items-start justify-between mb-4 gap-4">
            <div>
              <h2 className="text-lg font-semibold">{t('devicesTitle')}</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{t('devicesDesc')}</p>
            </div>
            {devices.length > 0 && (
              <Button
                variant="ghost-danger"
                onClick={handleRevokeAllDevices}
                loading={revokingId === -1}
              >
                {t('devicesRevokeAll')}
              </Button>
            )}
          </div>

          {devicesLoading ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('devicesLoading')}</p>
          ) : devices.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('devicesEmpty')}</p>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {devices.map((device) => (
                <li key={device.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      {device.label || t('devicesUnknown')}
                      {getDeviceId() === device.id && (
                        <span className="ml-2 text-xs font-medium px-2 py-0.5 rounded-full bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">
                          {t('devicesCurrent')}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      {t('devicesExpires', { date: formatDate(device.expires_at) })}
                      {device.last_used_at &&
                        ` · ${t('devicesLastUsed', { date: formatDate(device.last_used_at) })}`}
                    </p>
                  </div>
                  <Button
                    variant="ghost-danger"
                    onClick={() => handleRevokeDevice(device.id)}
                    loading={revokingId === device.id}
                  >
                    {t('devicesRevoke')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ── Personal access tokens ── */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 mt-6">
        <div className="flex items-start justify-between mb-4 gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t('tokensTitle')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{t('tokensDesc')}</p>
          </div>
          {tokens.length > 0 && (
            <Button
              variant="ghost-danger"
              onClick={handleRevokeAllTokens}
              loading={tokenRevokingId === -1}
            >
              {t('tokensRevokeAll')}
            </Button>
          )}
        </div>

        {createdToken && (
          <div className="mb-4 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-4 space-y-2">
            <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
              {t('tokensCreatedWarning')}
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={createdToken}
                className="flex-1 text-xs font-mono bg-white dark:bg-gray-700 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2 text-gray-700 dark:text-gray-200 select-all min-w-0"
                onFocus={(e) => e.target.select()}
              />
              <Button variant="secondary" onClick={handleCopyCreatedToken}>
                {tokenCopied ? t('tokensCopied') : t('tokensCopy')}
              </Button>
              <Button variant="ghost" onClick={() => setCreatedToken(null)}>
                {t('tokensDismiss')}
              </Button>
            </div>
          </div>
        )}

        {!showTokenForm ? (
          <div className="mb-4">
            <Button variant="secondary" onClick={() => setShowTokenForm(true)}>
              {t('tokensNew')}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleCreateToken} className="mb-4 space-y-3 max-w-sm">
            <Input
              label={t('tokensName')}
              value={newTokenName}
              onChange={(e) => setNewTokenName(e.target.value)}
              required
              maxLength={100}
              placeholder={t('tokensNamePlaceholder')}
            />
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('tokensScope')}
              </label>
              <select
                value={newTokenScope}
                onChange={(e) => setNewTokenScope(e.target.value as PatScope)}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
              >
                <option value="read">{t('tokensScopeRead')}</option>
                <option value="read_write">{t('tokensScopeReadWrite')}</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('tokensExpiry')}
              </label>
              <select
                value={newTokenExpiry}
                onChange={(e) => setNewTokenExpiry(e.target.value as '30' | '90' | '365' | 'never')}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
              >
                <option value="30">{t('tokensExpiry30')}</option>
                <option value="90">{t('tokensExpiry90')}</option>
                <option value="365">{t('tokensExpiry365')}</option>
                <option value="never">{t('tokensExpiryNever')}</option>
              </select>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" type="submit" loading={creatingToken}>
                {t('tokensCreate')}
              </Button>
              <Button variant="secondary" type="button" onClick={() => setShowTokenForm(false)}>
                {t('cancel')}
              </Button>
            </div>
          </form>
        )}

        {tokensLoading ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('tokensLoading')}</p>
        ) : tokens.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('tokensEmpty')}</p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {tokens.map((token) => {
              const expired = token.expires_at !== null && new Date(token.expires_at) < new Date();
              return (
                <li key={token.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      {token.name}
                      <span className="ml-2 font-mono text-xs text-gray-400 dark:text-gray-500">
                        {token.token_prefix}…
                      </span>
                      <span className={`ml-2 text-xs font-medium px-2 py-0.5 rounded-full ${
                        token.scope === 'read_write'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                          : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400'
                      }`}>
                        {token.scope === 'read_write' ? t('tokensScopeReadWrite') : t('tokensScopeRead')}
                      </span>
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      {expired ? (
                        <span className="text-red-500 dark:text-red-400">{t('tokensExpired')}</span>
                      ) : token.expires_at ? (
                        t('tokensExpires', { date: formatDate(token.expires_at) })
                      ) : (
                        t('tokensNeverExpires')
                      )}
                      {' · '}
                      {token.last_used_at
                        ? t('tokensLastUsed', { date: formatDate(token.last_used_at) })
                        : t('tokensNeverUsed')}
                    </p>
                  </div>
                  <Button
                    variant="ghost-danger"
                    onClick={() => handleRevokeToken(token.id)}
                    loading={tokenRevokingId === token.id}
                  >
                    {t('tokensRevoke')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ── App version ── */}
      <div className="mt-6 text-center">
        <p className="text-xs text-gray-400 dark:text-gray-500">
          NoteVault{' '}
          <span className="font-mono bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 px-1.5 py-0.5 rounded text-[11px]">
            v{APP_VERSION}
          </span>
        </p>
      </div>
    </div>
  );
}
