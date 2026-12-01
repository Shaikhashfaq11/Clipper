import { useState } from 'react';
import { Check, Copy, ExternalLink, Instagram, Unlink, Youtube } from 'lucide-react';
import type {
  ConnectedAccount,
  OAuthProviderStatus,
  SocialPlatform,
} from '../types/studio';

interface SocialAccountsViewProps {
  accounts: ConnectedAccount[];
  oauthStatus: OAuthProviderStatus | null;
  onStartOAuth: (platform: SocialPlatform) => Promise<void>;
  onConnectSandbox: (platform: SocialPlatform, handle?: string) => Promise<void>;
  onDisconnect: (platform: SocialPlatform) => Promise<void>;
  statusMessage: string | null;
}

export function SocialAccountsView({
  accounts,
  oauthStatus,
  onStartOAuth,
  onConnectSandbox,
  onDisconnect,
  statusMessage,
}: SocialAccountsViewProps) {
  const [ytHandleInput, setYtHandleInput] = useState('@MyShortsChannel');
  const [igHandleInput, setIgHandleInput] = useState('@my.reels.studio');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const ytAccount = accounts.find((a) => a.platform === 'youtube' && a.connected);
  const igAccount = accounts.find((a) => a.platform === 'instagram' && a.connected);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const platforms: Array<{
    id: SocialPlatform;
    name: string;
    subtitle: string;
    icon: typeof Youtube;
    iconColor: string;
    account: ConnectedAccount | undefined;
    configured: boolean;
    callbackUrl: string;
    envVars: string[];
    handleValue: string;
    onHandleChange: (v: string) => void;
  }> = [
    {
      id: 'youtube',
      name: 'YouTube Shorts',
      subtitle: 'Upload extracted 9:16 clips directly to your YouTube channel via Google OAuth 2.0.',
      icon: Youtube,
      iconColor: 'text-[#EF4444]',
      account: ytAccount,
      configured: Boolean(oauthStatus?.youtubeConfigured),
      callbackUrl:
        oauthStatus?.youtubeCallbackUrl || `${window.location.origin}/auth/youtube/callback`,
      envVars: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
      handleValue: ytHandleInput,
      onHandleChange: setYtHandleInput,
    },
    {
      id: 'instagram',
      name: 'Instagram Reels',
      subtitle: 'Publish captioned vertical clips to your Instagram Creator or Business profile via Meta Graph API.',
      icon: Instagram,
      iconColor: 'text-[#EC4899]',
      account: igAccount,
      configured: Boolean(oauthStatus?.instagramConfigured),
      callbackUrl:
        oauthStatus?.instagramCallbackUrl || `${window.location.origin}/auth/instagram/callback`,
      envVars: ['INSTAGRAM_CLIENT_ID', 'INSTAGRAM_CLIENT_SECRET'],
      handleValue: igHandleInput,
      onHandleChange: setIgHandleInput,
    },
  ];

  return (
    <main className="mx-auto max-w-[1120px] px-4 py-8 sm:px-6">
      <div className="mb-7 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">
            Connected Social Accounts
          </h1>
          <p className="mt-1 text-sm text-[#9BA3B4]">
            Connect YouTube and Instagram once to publish selected clips directly from Clip Studio.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-[#8D96AA]">
          {accounts.filter((a) => a.connected).length} of 2 channels connected
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="mb-6 rounded-lg border border-white/[0.12] bg-[#151A24] px-4 py-3 text-sm text-[#E2E8F0]"
        >
          {statusMessage}
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        {platforms.map((item) => {
          const Icon = item.icon;
          const isConnected = Boolean(item.account);

          return (
            <section
              key={item.id}
              aria-label={item.name}
              className="flex flex-col justify-between rounded-xl border border-white/[0.09] bg-[#12161F] p-6"
            >
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1A1F2C]">
                      <Icon className={`h-5 w-5 ${item.iconColor}`} />
                    </div>
                    <div>
                      <h2 className="text-base font-semibold text-white">{item.name}</h2>
                      <p className="text-xs text-[#8D96AA]">
                        {isConnected
                          ? item.account!.mode === 'oauth'
                            ? 'Live OAuth Connected'
                            : 'Sandbox Preview Connected'
                          : item.configured
                            ? 'OAuth Ready'
                            : 'Needs OAuth Keys or Sandbox Preview'}
                      </p>
                    </div>
                  </div>
                </div>

                <p className="mt-4 text-sm leading-relaxed text-[#9BA3B4]">
                  {item.subtitle}
                </p>

                {isConnected && item.account ? (
                  <div className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-[#22C55E]/25 bg-[#22C55E]/[0.07] p-3.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={item.account.avatarUrl}
                        alt={item.account.accountName}
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 rounded-full object-cover border border-white/15 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-white">
                          {item.account.accountName}
                        </div>
                        <div className="truncate text-xs text-[#86EFAC]">
                          {item.account.handle} ·{' '}
                          {item.account.mode === 'oauth' ? 'OAuth Active' : 'Preview Mode'}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDisconnect(item.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#161A23] px-3 py-1.5 text-xs font-medium text-[#D6DCE8] whitespace-nowrap shrink-0 hover:border-[#EF4444]/50 hover:text-[#FCA5A5] transition-colors cursor-pointer"
                    >
                      <Unlink className="h-3.5 w-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    {/* Real OAuth Button */}
                    <button
                      type="button"
                      onClick={() => onStartOAuth(item.id)}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#F43F5E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#E11D48] transition-colors cursor-pointer"
                    >
                      <ExternalLink className="h-4 w-4" />
                      <span>
                        {item.configured
                          ? `Connect ${item.name} with OAuth`
                          : `Connect ${item.name} (Requires OAuth Keys)`}
                      </span>
                    </button>

                    {/* Sandbox Preview Connect for instant end-to-end testing */}
                    <div className="border-t border-white/[0.08] pt-4">
                      <label
                        htmlFor={`sandbox-handle-${item.id}`}
                        className="block text-xs font-medium text-[#C5CDDD] mb-1.5"
                      >
                        Quick Preview Mode (test clip upload without OAuth setup)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id={`sandbox-handle-${item.id}`}
                          type="text"
                          value={item.handleValue}
                          onChange={(e) => item.onHandleChange(e.target.value)}
                          placeholder="@yourhandle"
                          className="flex-1 rounded-lg border border-white/[0.1] bg-[#0B0D11] px-3 py-2 text-xs text-white focus:border-[#F43F5E] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => onConnectSandbox(item.id, item.handleValue)}
                          className="rounded-lg border border-white/[0.12] bg-[#1B202D] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#252C3D] transition-colors cursor-pointer"
                        >
                          Connect Preview
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Callback URI Reference */}
              <div className="mt-6 border-t border-white/[0.07] pt-4">
                <div className="flex items-center justify-between text-[11px] text-[#8D96AA] mb-1.5">
                  <span>OAuth Redirect URI</span>
                  <span className="font-mono">{item.envVars.join(' / ')}</span>
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0B0D11] px-3 py-2">
                  <code className="flex-1 truncate font-mono text-[11px] text-[#C5CDDD]">
                    {item.callbackUrl}
                  </code>
                  <button
                    type="button"
                    aria-label={`Copy ${item.name} callback URL`}
                    onClick={() => handleCopy(item.id, item.callbackUrl)}
                    className="rounded p-1 text-[#9BA3B4] hover:text-white transition-colors cursor-pointer"
                  >
                    {copiedKey === item.id ? (
                      <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </main>
  );
}
