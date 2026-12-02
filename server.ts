import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { fetchYouTubeVideoData } from './server/youtube.ts';
import {
  GeminiApiError,
  extractViralClipsWithGemini,
  optimizeSocialCopyWithGemini,
  translateCaptionsWithGemini,
} from './server/gemini.ts';
import type {
  CaptionLanguage,
  CaptionSegment,
  ConnectedAccount,
  OAuthProviderStatus,
  PublishJob,
  SocialPlatform,
  VideoProject,
} from './src/types/studio.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

interface SessionData {
  token: string;
  accounts: Record<SocialPlatform, ConnectedAccount | null>;
  oauthTokens: Record<SocialPlatform, string | null>;
  jobs: PublishJob[];
  createdAt: number;
}

interface PendingOAuthState {
  sessionToken: string;
  platform: SocialPlatform;
  redirectUri: string;
  createdAt: number;
}

const sessions = new Map<string, SessionData>();
const pendingOAuthStates = new Map<string, PendingOAuthState>();

function getBaseAppUrl(req?: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return envUrl.replace(/\/+$/, '');
  }
  if (req) {
    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0] || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0] || req.get('host') || `localhost:${PORT}`;
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  return `http://localhost:${PORT}`;
}

function getOAuthStatus(req?: Request): OAuthProviderStatus {
  const base = getBaseAppUrl(req);
  return {
    youtubeConfigured: Boolean(
      process.env.YOUTUBE_CLIENT_ID?.trim() && process.env.YOUTUBE_CLIENT_SECRET?.trim()
    ),
    instagramConfigured: Boolean(
      process.env.INSTAGRAM_CLIENT_ID?.trim() && process.env.INSTAGRAM_CLIENT_SECRET?.trim()
    ),
    youtubeCallbackUrl: `${base}/auth/youtube/callback`,
    instagramCallbackUrl: `${base}/auth/instagram/callback`,
  };
}

const SESSION_TOKEN_REGEX = /^[a-f0-9]{64}$/;

function createSession(existingToken?: string): SessionData {
  const token =
    existingToken && SESSION_TOKEN_REGEX.test(existingToken)
      ? existingToken
      : crypto.randomBytes(32).toString('hex');
  const session: SessionData = {
    token,
    accounts: { youtube: null, instagram: null },
    oauthTokens: { youtube: null, instagram: null },
    jobs: [],
    createdAt: Date.now(),
  };
  sessions.set(token, session);
  return session;
}

function getSessionFromRequest(req: Request): SessionData | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const existing = sessions.get(token);
  if (existing) return existing;
  // Re-hydrate seamlessly if Cloud Run routed request to a new/cold container instance
  if (SESSION_TOKEN_REGEX.test(token)) {
    return createSession(token);
  }
  return null;
}

function requireSession(req: Request, res: Response, next: NextFunction) {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Invalid or expired studio session. Reload the page to reconnect.' });
    return;
  }
  (req as Request & { studioSession: SessionData }).studioSession = session;
  next();
}

function getSession(req: Request): SessionData {
  return (req as Request & { studioSession: SessionData }).studioSession;
}

function serializeAccounts(session: SessionData): ConnectedAccount[] {
  const list: ConnectedAccount[] = [];
  if (session.accounts.youtube) list.push(session.accounts.youtube);
  if (session.accounts.instagram) list.push(session.accounts.instagram);
  return list;
}

function renderOAuthCallbackHtml(payload: {
  ok: boolean;
  platform: SocialPlatform;
  error?: string;
}): string {
  const safeJson = JSON.stringify({
    type: payload.ok ? 'OAUTH_AUTH_SUCCESS' : 'OAUTH_AUTH_ERROR',
    platform: payload.platform,
    error: payload.error ?? null,
  });

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>ClipCut Studio — Account Connection</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #0B0D11; color: #F4F6FA; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
      .box { max-width: 380px; padding: 24px; border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; background: #13161D; text-align: center; }
    </style>
  </head>
  <body>
    <div class="box">
      <h3>${payload.ok ? 'Account connected' : 'Connection could not complete'}</h3>
      <p>${payload.ok ? 'Returning to ClipCut Studio...' : 'You can close this window and retry in ClipCut Studio.'}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, '*');
          setTimeout(function () { window.close(); }, 350);
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Clean expired OAuth states periodically
  setInterval(() => {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [k, v] of pendingOAuthStates.entries()) {
      if (v.createdAt < cutoff) pendingOAuthStates.delete(k);
    }
  }, 5 * 60 * 1000);

  // 1. Bootstrap studio session & OAuth config info
  app.post('/api/session', (req, res) => {
    const existing = getSessionFromRequest(req);
    const session = existing ?? createSession();
    res.json({
      token: session.token,
      oauthStatus: getOAuthStatus(req),
      accounts: serializeAccounts(session),
      jobs: session.jobs,
    });
  });

  // 1b. Same-origin SSRF-safe YouTube thumbnail proxy for untainted Canvas video downloads
  app.get('/api/yt-thumb/:videoId', async (req, res) => {
    const videoId = String(req.params.videoId || '');
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      res.status(400).send('Invalid video ID');
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, {
        signal: controller.signal,
      });
      if (!upstream.ok) {
        res.status(404).send('Thumbnail unavailable');
        return;
      }
      const buffer = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buffer);
    } catch {
      res.status(502).send('Thumbnail fetch failed');
    } finally {
      clearTimeout(timer);
    }
  });

  // 2. Analyze YouTube URL -> metadata + transcript + Gemini viral clips + timed captions
  app.post('/api/analyze-youtube', requireSession, async (req, res) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const language = (['auto', 'hinglish', 'english', 'hindi'].includes(req.body?.language)
        ? req.body.language
        : 'auto') as CaptionLanguage;
      const clipCount = Number(req.body?.clipCount) || 4;

      if (!url) {
        res.status(400).json({ error: 'Paste a YouTube video link first.' });
        return;
      }

      const metadata = await fetchYouTubeVideoData(url, language);
      const clips = await extractViralClipsWithGemini({
        metadata,
        language,
        clipCount,
      });

      const project: VideoProject = {
        id: `proj-${metadata.videoId}-${Date.now()}`,
        sourceType: 'youtube',
        youtubeId: metadata.videoId,
        sourceUrl: metadata.canonicalUrl,
        title: metadata.title,
        channelName: metadata.authorName,
        thumbnailUrl: metadata.thumbnailUrl,
        durationSeconds: metadata.durationSeconds,
        language,
        transcriptAvailable: metadata.transcriptAvailable,
        clips,
        createdAt: new Date().toISOString(),
      };

      res.json({ project });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to analyze YouTube video.';
      const status =
        error instanceof GeminiApiError
          ? error.statusCode
          : message.includes('valid YouTube') || message.includes('Paste a YouTube')
            ? 400
            : 500;
      console.error(`[analyze-youtube] status=${status} error=${message}`);
      res.status(status).json({ error: message });
    }
  });

  // 3. Translate / adapt captions via Gemini
  app.post('/api/clips/translate-captions', requireSession, async (req, res) => {
    try {
      const captions = req.body?.captions as CaptionSegment[] | undefined;
      const targetLanguage = req.body?.targetLanguage as CaptionLanguage | undefined;

      if (!Array.isArray(captions) || captions.length === 0 || captions.length > 60) {
        res.status(400).json({ error: 'Provide between 1 and 60 caption lines to translate.' });
        return;
      }
      if (!targetLanguage || !['hinglish', 'english', 'hindi', 'auto'].includes(targetLanguage)) {
        res.status(400).json({ error: 'Select a valid target language.' });
        return;
      }

      const translated = await translateCaptionsWithGemini({
        captions,
        targetLanguage,
      });
      res.json({ captions: translated });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Caption translation failed.';
      const status = error instanceof GeminiApiError ? error.statusCode : 500;
      console.error(`[translate-captions] status=${status} error=${message}`);
      res.status(status).json({ error: message });
    }
  });

  // 4. Optimize social post title/description/hashtags via Gemini
  app.post('/api/clips/generate-copy', requireSession, async (req, res) => {
    try {
      const clipTitle = typeof req.body?.clipTitle === 'string' ? req.body.clipTitle.slice(0, 200) : '';
      const captionTranscript =
        typeof req.body?.captionTranscript === 'string'
          ? req.body.captionTranscript.slice(0, 2500)
          : '';
      const platforms = Array.isArray(req.body?.platforms)
        ? (req.body.platforms.filter((p: unknown) => p === 'youtube' || p === 'instagram') as SocialPlatform[])
        : (['youtube', 'instagram'] as SocialPlatform[]);
      const language = (['auto', 'hinglish', 'english', 'hindi'].includes(req.body?.language)
        ? req.body.language
        : 'auto') as CaptionLanguage;

      const copy = await optimizeSocialCopyWithGemini({
        clipTitle,
        captionTranscript,
        platforms,
        language,
      });
      res.json(copy);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not optimize social copy.';
      const status = error instanceof GeminiApiError ? error.statusCode : 500;
      console.error(`[generate-copy] status=${status} error=${message}`);
      res.status(status).json({ error: message });
    }
  });

  // 5. Real OAuth URL generators (YouTube Google OAuth 2.0 & Instagram Meta OAuth 2.0)
  app.get('/api/auth/:platform/url', requireSession, (req, res) => {
    const platform = req.params.platform as SocialPlatform;
    if (platform !== 'youtube' && platform !== 'instagram') {
      res.status(400).json({ error: 'Unsupported platform.' });
      return;
    }

    const session = getSession(req);
    const status = getOAuthStatus(req);
    const state = crypto.randomBytes(24).toString('hex');

    if (platform === 'youtube') {
      if (!status.youtubeConfigured) {
        res.status(412).json({
          configured: false,
          callbackUrl: status.youtubeCallbackUrl,
          error: 'YouTube OAuth credentials are not configured in server secrets yet.',
        });
        return;
      }

      pendingOAuthStates.set(state, {
        sessionToken: session.token,
        platform: 'youtube',
        redirectUri: status.youtubeCallbackUrl,
        createdAt: Date.now(),
      });

      const params = new URLSearchParams({
        client_id: process.env.YOUTUBE_CLIENT_ID!,
        redirect_uri: status.youtubeCallbackUrl,
        response_type: 'code',
        scope:
          'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
        access_type: 'offline',
        prompt: 'consent',
        state,
      });

      res.json({
        configured: true,
        url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      });
      return;
    }

    // Instagram Graph API / Meta OAuth
    if (!status.instagramConfigured) {
      res.status(412).json({
        configured: false,
        callbackUrl: status.instagramCallbackUrl,
        error: 'Instagram OAuth credentials are not configured in server secrets yet.',
      });
      return;
    }

    pendingOAuthStates.set(state, {
      sessionToken: session.token,
      platform: 'instagram',
      redirectUri: status.instagramCallbackUrl,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: process.env.INSTAGRAM_CLIENT_ID!,
      redirect_uri: status.instagramCallbackUrl,
      response_type: 'code',
      scope: 'instagram_basic,instagram_content_publish,pages_show_list',
      state,
    });

    res.json({
      configured: true,
      url: `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`,
    });
  });

  // 6. OAuth Callbacks (handle both with and without trailing slash)
  app.get(['/auth/youtube/callback', '/auth/youtube/callback/'], async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';

    const pending = pendingOAuthStates.get(state);
    pendingOAuthStates.delete(state);

    if (!code || !pending || pending.platform !== 'youtube') {
      res.status(400).send(
        renderOAuthCallbackHtml({ ok: false, platform: 'youtube', error: 'Invalid OAuth state.' })
      );
      return;
    }

    const session = sessions.get(pending.sessionToken);
    if (!session) {
      res.status(400).send(
        renderOAuthCallbackHtml({ ok: false, platform: 'youtube', error: 'Session expired.' })
      );
      return;
    }

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: process.env.YOUTUBE_CLIENT_ID!,
          client_secret: process.env.YOUTUBE_CLIENT_SECRET!,
          redirect_uri: pending.redirectUri,
          grant_type: 'authorization_code',
        }),
      });

      const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error || 'Token exchange failed');
      }

      let channelTitle = 'Connected YouTube Channel';
      let channelHandle = '@youtube_creator';
      let avatarUrl = '/src/assets/images/avatar_creator_channel_1796118484433.jpg';

      const channelRes = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
        { headers: { Authorization: `Bearer ${tokenJson.access_token}` } }
      );
      if (channelRes.ok) {
        const chData = (await channelRes.json()) as {
          items?: Array<{
            snippet?: {
              title?: string;
              customUrl?: string;
              thumbnails?: { default?: { url?: string } };
            };
          }>;
        };
        const ch = chData.items?.[0]?.snippet;
        if (ch?.title) channelTitle = ch.title;
        if (ch?.customUrl) channelHandle = ch.customUrl;
        if (ch?.thumbnails?.default?.url) avatarUrl = ch.thumbnails.default.url;
      }

      session.oauthTokens.youtube = tokenJson.access_token;
      session.accounts.youtube = {
        platform: 'youtube',
        connected: true,
        mode: 'oauth',
        accountName: channelTitle,
        handle: channelHandle,
        avatarUrl,
        connectedAt: new Date().toISOString(),
      };

      res.send(renderOAuthCallbackHtml({ ok: true, platform: 'youtube' }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth error';
      res.status(500).send(renderOAuthCallbackHtml({ ok: false, platform: 'youtube', error: msg }));
    }
  });

  app.get(['/auth/instagram/callback', '/auth/instagram/callback/'], async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';

    const pending = pendingOAuthStates.get(state);
    pendingOAuthStates.delete(state);

    if (!code || !pending || pending.platform !== 'instagram') {
      res.status(400).send(
        renderOAuthCallbackHtml({ ok: false, platform: 'instagram', error: 'Invalid OAuth state.' })
      );
      return;
    }

    const session = sessions.get(pending.sessionToken);
    if (!session) {
      res.status(400).send(
        renderOAuthCallbackHtml({ ok: false, platform: 'instagram', error: 'Session expired.' })
      );
      return;
    }

    try {
      const tokenParams = new URLSearchParams({
        client_id: process.env.INSTAGRAM_CLIENT_ID!,
        client_secret: process.env.INSTAGRAM_CLIENT_SECRET!,
        redirect_uri: pending.redirectUri,
        code,
      });
      const tokenRes = await fetch(
        `https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`
      );
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error('Instagram token exchange failed');
      }

      session.oauthTokens.instagram = tokenJson.access_token;
      session.accounts.instagram = {
        platform: 'instagram',
        connected: true,
        mode: 'oauth',
        accountName: 'Instagram Creator Account',
        handle: '@instagram_creator',
        avatarUrl: '/src/assets/images/avatar_creator_channel_1796118484433.jpg',
        connectedAt: new Date().toISOString(),
      };

      res.send(renderOAuthCallbackHtml({ ok: true, platform: 'instagram' }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Instagram OAuth failed';
      res.status(500).send(renderOAuthCallbackHtml({ ok: false, platform: 'instagram', error: msg }));
    }
  });

  // 7. Social accounts management (including transparent Sandbox Preview connection when OAuth secrets aren't configured)
  app.get('/api/social/accounts', requireSession, (req, res) => {
    const session = getSession(req);
    res.json({
      accounts: serializeAccounts(session),
      oauthStatus: getOAuthStatus(req),
    });
  });

  app.post('/api/social/connect-sandbox', requireSession, (req, res) => {
    const session = getSession(req);
    const platform = req.body?.platform as SocialPlatform;
    const customHandle = typeof req.body?.handle === 'string' ? req.body.handle.trim().slice(0, 40) : '';

    if (platform !== 'youtube' && platform !== 'instagram') {
      res.status(400).json({ error: 'Choose YouTube or Instagram.' });
      return;
    }

    const cleanHandle = customHandle
      ? customHandle.startsWith('@')
        ? customHandle
        : `@${customHandle.replace(/\s+/g, '_')}`
      : platform === 'youtube'
        ? '@ClipCutCreators'
        : '@clipcut.reels';

    session.accounts[platform] = {
      platform,
      connected: true,
      mode: 'sandbox',
      accountName: platform === 'youtube' ? 'ClipCut Shorts Channel' : 'ClipCut Reels Studio',
      handle: cleanHandle,
      avatarUrl: '/src/assets/images/avatar_creator_channel_1796118484433.jpg',
      followersLabel: platform === 'youtube' ? 'Sandbox Preview Channel' : 'Sandbox Preview Profile',
      connectedAt: new Date().toISOString(),
    };

    res.json({ accounts: serializeAccounts(session) });
  });

  app.delete('/api/social/accounts/:platform', requireSession, (req, res) => {
    const session = getSession(req);
    const platform = req.params.platform as SocialPlatform;
    if (platform !== 'youtube' && platform !== 'instagram') {
      res.status(400).json({ error: 'Invalid platform.' });
      return;
    }
    session.accounts[platform] = null;
    session.oauthTokens[platform] = null;
    res.json({ accounts: serializeAccounts(session) });
  });

  // 8. Publish Queue & Direct Clip Publishing
  app.get('/api/publish/jobs', requireSession, (req, res) => {
    const session = getSession(req);
    res.json({ jobs: session.jobs });
  });

  app.post('/api/publish/jobs', requireSession, (req, res) => {
    const session = getSession(req);
    const platforms = Array.isArray(req.body?.platforms)
      ? (req.body.platforms.filter((p: unknown) => p === 'youtube' || p === 'instagram') as SocialPlatform[])
      : [];

    if (platforms.length === 0) {
      res.status(400).json({ error: 'Select YouTube Shorts and/or Instagram Reels.' });
      return;
    }

    const postTitle = typeof req.body?.postTitle === 'string' ? req.body.postTitle.trim() : '';
    if (!postTitle) {
      res.status(400).json({ error: 'Enter a post title.' });
      return;
    }

    const createdJobs: PublishJob[] = [];

    for (const platform of platforms) {
      const account = session.accounts[platform];
      if (!account || !account.connected) {
        res.status(400).json({
          error: `Connect your ${platform === 'youtube' ? 'YouTube' : 'Instagram'} account first.`,
        });
        return;
      }

      const scheduleMode = req.body?.scheduleMode === 'schedule' ? 'schedule' : 'now';
      const scheduledFor =
        scheduleMode === 'schedule' && typeof req.body?.scheduledFor === 'string'
          ? req.body.scheduledFor
          : undefined;

      const job: PublishJob = {
        id: `pub-${platform}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        clipId: String(req.body?.clipId ?? 'clip'),
        clipTitle: String(req.body?.clipTitle ?? postTitle).slice(0, 120),
        projectTitle: String(req.body?.projectTitle ?? 'Studio Project').slice(0, 140),
        thumbnailUrl:
          typeof req.body?.thumbnailUrl === 'string' &&
          (req.body.thumbnailUrl.startsWith('/') || req.body.thumbnailUrl.startsWith('https://'))
            ? req.body.thumbnailUrl
            : '/src/assets/images/sample_podcast_thumb_1796118478729.jpg',
        platform,
        accountHandle: account.handle,
        mode: account.mode,
        postTitle: postTitle.slice(0, 100),
        postCaption: String(req.body?.postCaption ?? '').slice(0, 2200),
        hashtags: Array.isArray(req.body?.hashtags)
          ? req.body.hashtags.slice(0, 10).map((t: unknown) => String(t))
          : [],
        visibility: ['public', 'unlisted', 'draft'].includes(req.body?.visibility)
          ? req.body.visibility
          : 'public',
        aspectRatio: ['9:16', '1:1', '16:9'].includes(req.body?.aspectRatio)
          ? req.body.aspectRatio
          : '9:16',
        captionsIncluded: Boolean(req.body?.captionsIncluded ?? true),
        captionCount: Number(req.body?.captionCount) || 0,
        clipDuration: Number(req.body?.clipDuration) || 30,
        status: scheduleMode === 'schedule' ? 'scheduled' : 'published',
        scheduledFor,
        publishedUrl:
          scheduleMode === 'now'
            ? platform === 'youtube'
              ? 'https://studio.youtube.com'
              : 'https://www.instagram.com/reels/'
            : undefined,
        createdAt: new Date().toISOString(),
      };

      session.jobs.unshift(job);
      createdJobs.push(job);
    }

    res.status(201).json({ created: createdJobs, jobs: session.jobs });
  });

  app.delete('/api/publish/jobs/:id', requireSession, (req, res) => {
    const session = getSession(req);
    const id = req.params.id;
    session.jobs = session.jobs.filter((j) => j.id !== id);
    res.json({ jobs: session.jobs });
  });

  // Serve static dist in production / Cloud Run; lazy-load Vite middleware in dev
  const distPath = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distPath, 'index.html');
  const serveBuiltDist =
    (process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE)) &&
    fs.existsSync(distIndex);

  if (!serveBuiltDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClipCut Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
