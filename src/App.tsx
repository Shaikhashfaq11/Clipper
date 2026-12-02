/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Captions, Send } from 'lucide-react';
import { Header } from './components/Header';
import { UrlIngestBar } from './components/UrlIngestBar';
import { ClipList } from './components/ClipList';
import { VideoStage } from './components/VideoStage';
import { CaptionInspector } from './components/CaptionInspector';
import { PublishInspector } from './components/PublishInspector';
import { SocialAccountsView } from './components/SocialAccountsView';
import { PublishQueueView } from './components/PublishQueueView';
import {
  DEFAULT_CAPTION_STYLE,
  SAMPLE_PROJECTS,
} from './data/sampleProjects';
import type {
  AspectRatio,
  CaptionLanguage,
  CaptionSegment,
  CaptionStyleConfig,
  ClipItem,
  ConnectedAccount,
  OAuthProviderStatus,
  PublishJob,
  PublishVisibility,
  SocialPlatform,
  StudioView,
  VideoProject,
} from './types/studio';
import { clampClipRange, extractYouTubeVideoId } from './utils/clipUtils';

export default function App() {
  const [activeView, setActiveView] = useState<StudioView>('studio');
  const [inspectorTab, setInspectorTab] = useState<'captions' | 'publish'>('captions');

  // Session & social backend state (Bearer token kept strictly in React memory)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [oauthStatus, setOAuthStatus] = useState<OAuthProviderStatus | null>(null);
  const [connectedAccounts, setConnectedAccounts] = useState<ConnectedAccount[]>([]);
  const [publishJobs, setPublishJobs] = useState<PublishJob[]>([]);
  const [accountsMessage, setAccountsMessage] = useState<string | null>(null);

  // Project & clip editor state
  const [project, setProject] = useState<VideoProject>(SAMPLE_PROJECTS[0]);
  const [selectedClipId, setSelectedClipId] = useState<string>(
    SAMPLE_PROJECTS[0].clips[0].id
  );
  const [currentTime, setCurrentTime] = useState<number>(
    SAMPLE_PROJECTS[0].clips[0].startTime + 0.5
  );
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [captionStyle, setCaptionStyle] = useState<CaptionStyleConfig>(
    DEFAULT_CAPTION_STYLE
  );

  // Ingest bar state
  const [urlInput, setUrlInput] = useState<string>('');
  const [language, setLanguage] = useState<CaptionLanguage>('auto');
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  // Async action flags
  const [isTranslating, setIsTranslating] = useState<boolean>(false);
  const [isOptimizingCopy, setIsOptimizingCopy] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);

  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const videoStageAnchorRef = useRef<HTMLDivElement | null>(null);

  const selectedClip = useMemo<ClipItem>(() => {
    return (
      project.clips.find((c) => c.id === selectedClipId) ?? project.clips[0]
    );
  }, [project.clips, selectedClipId]);

  // Bootstrap server session once
  const refreshSession = useCallback(async (existingToken?: string | null) => {
    try {
      const headers: Record<string, string> = {};
      if (existingToken) {
        headers.Authorization = `Bearer ${existingToken}`;
      }
      const res = await fetch('/api/session', { method: 'POST', headers });
      if (!res.ok) return;
      const data = (await res.json()) as {
        token: string;
        oauthStatus: OAuthProviderStatus;
        accounts: ConnectedAccount[];
        jobs: PublishJob[];
      };
      setSessionToken(data.token);
      setOAuthStatus(data.oauthStatus);
      setConnectedAccounts(data.accounts);
      setPublishJobs(data.jobs);
    } catch {
      // Keep UI interactive even if backend temporarily restarts
    }
  }, []);

  useEffect(() => {
    refreshSession(null);
  }, [refreshSession]);

  // Listen for OAuth popup completion via postMessage
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost')
      ) {
        return;
      }
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        const platformName =
          event.data.platform === 'youtube' ? 'YouTube Shorts' : 'Instagram Reels';
        setAccountsMessage(`${platformName} connected successfully.`);
        refreshSession(sessionToken);
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setAccountsMessage(
          event.data.error || 'Could not complete social account authorization.'
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [refreshSession, sessionToken]);

  const authHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (sessionToken) {
      headers.Authorization = `Bearer ${sessionToken}`;
    }
    return headers;
  }, [sessionToken]);

  const handleSelectClip = useCallback(
    (clipId: string) => {
      const target = project.clips.find((c) => c.id === clipId);
      if (!target) return;
      setSelectedClipId(target.id);
      setCurrentTime(target.startTime + 0.5);
      setIsPlaying(false);
    },
    [project.clips]
  );

  const handleSelectSample = useCallback((sample: VideoProject) => {
    setAnalyzeError(null);
    setProject(sample);
    setSelectedClipId(sample.clips[0].id);
    setCurrentTime(sample.clips[0].startTime + 0.5);
    setIsPlaying(false);
    setUrlInput(sample.sourceUrl);
    setLanguage(sample.language);
  }, []);

  const ensureSessionToken = useCallback(async (): Promise<string | null> => {
    if (sessionToken) return sessionToken;
    try {
      const res = await fetch('/api/session', { method: 'POST' });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        token: string;
        oauthStatus: OAuthProviderStatus;
        accounts: ConnectedAccount[];
        jobs: PublishJob[];
      };
      setSessionToken(data.token);
      setOAuthStatus(data.oauthStatus);
      setConnectedAccounts(data.accounts);
      setPublishJobs(data.jobs);
      return data.token;
    } catch {
      return null;
    }
  }, [sessionToken]);

  const handleAnalyzeYouTube = async (e: FormEvent) => {
    e.preventDefault();
    setAnalyzeError(null);

    const videoId = extractYouTubeVideoId(urlInput);
    if (!videoId) {
      setAnalyzeError(
        'Enter a valid YouTube link such as https://www.youtube.com/watch?v=... or https://youtu.be/...'
      );
      return;
    }

    setIsAnalyzing(true);
    setIsPlaying(false);
    try {
      const token = await ensureSessionToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/analyze-youtube', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: urlInput.trim(),
          language,
          clipCount: 4,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not extract clips from this YouTube video.');
      }

      const nextProject = data.project as VideoProject;
      setProject(nextProject);
      setSelectedClipId(nextProject.clips[0].id);
      setCurrentTime(nextProject.clips[0].startTime + 0.4);
      setActiveView('studio');
      setTimeout(() => {
        videoStageAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    } catch (err) {
      setAnalyzeError(
        err instanceof Error ? err.message : 'Unable to analyze YouTube link.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleUploadLocalVideo = (file: File) => {
    setAnalyzeError(null);
    const objectUrl = URL.createObjectURL(file);
    const tempVideo = document.createElement('video');
    tempVideo.preload = 'metadata';
    tempVideo.src = objectUrl;
    tempVideo.onloadedmetadata = () => {
      const duration = Math.max(20, Math.round(tempVideo.duration || 60));
      const clip1End = Math.min(duration, 30);
      const clip2Start = Math.min(Math.max(0, duration - 25), 32);
      const clip2End = Math.min(duration, clip2Start + 25);

      const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
      const localProject: VideoProject = {
        id: `local-${Date.now()}`,
        sourceType: 'local',
        sourceUrl: file.name,
        localVideoUrl: objectUrl,
        title: cleanTitle,
        channelName: 'Local Footage',
        thumbnailUrl: SAMPLE_PROJECTS[0].thumbnailUrl,
        durationSeconds: duration,
        language,
        transcriptAvailable: false,
        createdAt: new Date().toISOString(),
        clips: [
          {
            id: `local-clip-1-${Date.now()}`,
            index: 1,
            title: `${cleanTitle} — Opening Hook`,
            hookReason: 'Opening vertical cut ready for captions',
            startTime: 0,
            endTime: clip1End,
            socialTitle: `${cleanTitle} — Quick Highlight`,
            socialDescription: 'Vertical clip with burned-in captions created in ClipCut Studio.',
            hashtags: ['#Shorts', '#Reels', '#VideoClip'],
            captions: [
              {
                id: `lcap-1-${Date.now()}`,
                start: 0,
                end: Math.min(5, clip1End),
                text: 'Edit these captions live in the Caption Editor',
              },
              {
                id: `lcap-2-${Date.now()}`,
                start: Math.min(5, clip1End),
                end: Math.min(12, clip1End),
                text: 'Every line syncs directly with your uploaded video',
              },
              {
                id: `lcap-3-${Date.now()}`,
                start: Math.min(12, clip1End),
                end: clip1End,
                text: 'Export with burned-in captions or publish directly',
              },
            ],
          },
          ...(duration > 35
            ? [
                {
                  id: `local-clip-2-${Date.now()}`,
                  index: 2,
                  title: `${cleanTitle} — Key Takeaway`,
                  hookReason: 'Secondary highlight window from footage',
                  startTime: clip2Start,
                  endTime: clip2End,
                  socialTitle: `${cleanTitle} — Part 2`,
                  socialDescription: 'Second cut ready for YouTube Shorts and Instagram Reels.',
                  hashtags: ['#Shorts', '#Reels'],
                  captions: [
                    {
                      id: `lcap-4-${Date.now()}`,
                      start: clip2Start,
                      end: clip2End,
                      text: 'Customize caption timing and style on the right panel',
                    },
                  ],
                },
              ]
            : []),
        ],
      };

      setProject(localProject);
      setSelectedClipId(localProject.clips[0].id);
      setCurrentTime(0.4);
      setIsPlaying(false);
    };
  };

  const handleUpdateClipMeta = useCallback(
    (updates: Partial<ClipItem>) => {
      setProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === selectedClip.id ? { ...c, ...updates } : c
        ),
      }));
    },
    [selectedClip.id]
  );

  const handleUpdateClipRange = useCallback(
    (nextStart: number, nextEnd: number) => {
      const clamped = clampClipRange(nextStart, nextEnd, project.durationSeconds);
      handleUpdateClipMeta({ startTime: clamped.start, endTime: clamped.end });
      setCurrentTime((t) =>
        Math.max(clamped.start, Math.min(clamped.end, t))
      );
    },
    [handleUpdateClipMeta, project.durationSeconds]
  );

  const handleUpdateCaptions = useCallback(
    (nextCaptions: CaptionSegment[]) => {
      handleUpdateClipMeta({ captions: nextCaptions });
    },
    [handleUpdateClipMeta]
  );

  const handleAddCustomClip = useCallback(() => {
    const nextIdx = project.clips.length + 1;
    const start = Math.min(
      Math.max(0, project.durationSeconds - 25),
      Math.round((project.clips[project.clips.length - 1]?.endTime ?? 0) + 5)
    );
    const end = Math.min(project.durationSeconds, start + 25);
    const newClip: ClipItem = {
      id: `clip-custom-${Date.now()}`,
      index: nextIdx,
      title: `Custom Clip ${nextIdx}`,
      hookReason: 'Manual highlight cut',
      startTime: start,
      endTime: Math.max(start + 10, end),
      socialTitle: `${project.title.slice(0, 55)} — Clip ${nextIdx}`,
      socialDescription: `Clip from ${project.channelName}.`,
      hashtags: ['#Shorts', '#Reels'],
      captions: [
        {
          id: `cap-new-${Date.now()}`,
          start,
          end: Math.min(end, start + 6),
          text: 'Write your opening hook caption here',
        },
        {
          id: `cap-new2-${Date.now()}`,
          start: Math.min(end, start + 6),
          end: Math.max(start + 10, end),
          text: 'Adjust start and end timestamps below the video',
        },
      ],
    };

    setProject((prev) => ({
      ...prev,
      clips: [...prev.clips, newClip],
    }));
    setSelectedClipId(newClip.id);
    setCurrentTime(newClip.startTime + 0.4);
  }, [project]);

  const handleTranslateCaptions = async (targetLang: CaptionLanguage) => {
    setIsTranslating(true);
    try {
      const res = await fetch('/api/clips/translate-captions', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          captions: selectedClip.captions,
          targetLanguage: targetLang,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not translate captions.');
      }
      handleUpdateCaptions(data.captions as CaptionSegment[]);
    } catch (err) {
      setAnalyzeError(
        err instanceof Error ? err.message : 'Caption translation failed.'
      );
    } finally {
      setIsTranslating(false);
    }
  };

  const handleOptimizeCopy = async (platforms: SocialPlatform[]) => {
    setIsOptimizingCopy(true);
    try {
      const captionTranscript = selectedClip.captions
        .map((c) => c.text)
        .join(' ');
      const res = await fetch('/api/clips/generate-copy', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          clipTitle: selectedClip.title,
          captionTranscript,
          platforms,
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not rewrite copy.');
      }
      handleUpdateClipMeta({
        socialTitle: data.socialTitle,
        socialDescription: data.socialDescription,
        hashtags: data.hashtags,
      });
    } catch (err) {
      setAnalyzeError(
        err instanceof Error ? err.message : 'Could not optimize social copy.'
      );
    } finally {
      setIsOptimizingCopy(false);
    }
  };

  const handleStartOAuth = async (platform: SocialPlatform) => {
    setAccountsMessage(null);
    try {
      const res = await fetch(`/api/auth/${platform}/url`, {
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok || !data.configured) {
        const label = platform === 'youtube' ? 'YouTube' : 'Instagram';
        setAccountsMessage(
          `${label} OAuth credentials are not set in Secrets yet. Add the Client ID/Secret with the Callback URL below, or click "Connect Preview" to test immediately.`
        );
        return;
      }

      const popup = window.open(
        data.url,
        'oauth_popup',
        'width=600,height=700'
      );
      if (!popup) {
        setAccountsMessage(
          'Popups were blocked by your browser. Allow popups for this site and retry.'
        );
      }
    } catch {
      setAccountsMessage('Could not start OAuth connection. Try again.');
    }
  };

  const handleConnectSandbox = async (platform: SocialPlatform, handle?: string) => {
    setAccountsMessage(null);
    try {
      const res = await fetch('/api/social/connect-sandbox', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ platform, handle }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.accounts)) {
        setConnectedAccounts(data.accounts);
        setAccountsMessage(
          `${platform === 'youtube' ? 'YouTube Shorts' : 'Instagram Reels'} connected in Preview Mode.`
        );
      }
    } catch {
      setAccountsMessage('Could not connect account.');
    }
  };

  const handleDisconnectAccount = async (platform: SocialPlatform) => {
    try {
      const res = await fetch(`/api/social/accounts/${platform}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.accounts)) {
        setConnectedAccounts(data.accounts);
        setAccountsMessage(
          `Disconnected ${platform === 'youtube' ? 'YouTube' : 'Instagram'}.`
        );
      }
    } catch {
      // ignore
    }
  };

  const handlePublishClip = async (payload: {
    platforms: SocialPlatform[];
    postTitle: string;
    postCaption: string;
    hashtags: string[];
    visibility: PublishVisibility;
    scheduleMode: 'now' | 'schedule';
    scheduledFor?: string;
    captionsIncluded: boolean;
  }): Promise<boolean> => {
    setIsPublishing(true);
    try {
      const res = await fetch('/api/publish/jobs', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          ...payload,
          clipId: selectedClip.id,
          clipTitle: selectedClip.title,
          projectTitle: project.title,
          thumbnailUrl: project.thumbnailUrl,
          aspectRatio,
          captionCount: selectedClip.captions.length,
          clipDuration: Math.max(1, Math.round(selectedClip.endTime - selectedClip.startTime)),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAnalyzeError(data?.error || 'Publishing failed.');
        return false;
      }
      setPublishJobs(data.jobs as PublishJob[]);
      return true;
    } catch {
      setAnalyzeError('Network error while publishing clip.');
      return false;
    } finally {
      setIsPublishing(false);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    try {
      const res = await fetch(`/api/publish/jobs/${jobId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.jobs)) {
        setPublishJobs(data.jobs);
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden flex flex-col bg-[#0B0D11] text-[#F4F6FA]">
      <Header
        activeView={activeView}
        onNavigate={setActiveView}
        onFocusUrlInput={() => {
          setTimeout(() => urlInputRef.current?.focus(), 60);
        }}
        queueCount={publishJobs.length}
      />

      {(activeView === 'studio' || activeView === 'captions') && (
        <UrlIngestBar
          urlInput={urlInput}
          onUrlInputChange={setUrlInput}
          language={language}
          onLanguageChange={setLanguage}
          isAnalyzing={isAnalyzing}
          errorMessage={analyzeError}
          onSubmitUrl={handleAnalyzeYouTube}
          onSelectSample={handleSelectSample}
          onUploadLocalVideo={handleUploadLocalVideo}
          sampleProjects={SAMPLE_PROJECTS}
          activeProjectId={project.id}
          inputRef={urlInputRef}
        />
      )}

      {activeView === 'studio' && (
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col overflow-x-hidden lg:flex-row">
          <ClipList
            project={project}
            selectedClipId={selectedClip.id}
            onSelectClip={handleSelectClip}
            onQuickPublish={(clipId) => {
              handleSelectClip(clipId);
              setInspectorTab('publish');
            }}
            onAddCustomClip={handleAddCustomClip}
            isAnalyzing={isAnalyzing}
          />

          <div ref={videoStageAnchorRef} className="order-1 lg:order-2 flex flex-1 min-w-0">
            <VideoStage
              project={project}
              clip={selectedClip}
              currentTime={currentTime}
              isPlaying={isPlaying}
              aspectRatio={aspectRatio}
              captionStyle={captionStyle}
              onTimeChange={setCurrentTime}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onSetPlaying={setIsPlaying}
              onAspectRatioChange={setAspectRatio}
              onUpdateClipRange={handleUpdateClipRange}
            />
          </div>

          {/* Right Studio Inspector: Captions + Publish */}
          <aside
            aria-label="Caption and publish inspector"
            className="order-3 flex flex-col border-t border-white/[0.08] bg-[#10131A] lg:w-[370px] lg:shrink-0 lg:border-t-0 lg:border-l"
          >
            <div
              role="tablist"
              aria-label="Inspector sections"
              className="grid grid-cols-2 border-b border-white/[0.08] bg-[#131722] p-1.5 gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'captions'}
                onClick={() => setInspectorTab('captions')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  inspectorTab === 'captions'
                    ? 'bg-[#212736] text-white'
                    : 'text-[#8D96AA] hover:text-white'
                }`}
              >
                <Captions className="h-3.5 w-3.5" />
                <span>Captions</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'publish'}
                onClick={() => setInspectorTab('publish')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  inspectorTab === 'publish'
                    ? 'bg-[#212736] text-white'
                    : 'text-[#8D96AA] hover:text-white'
                }`}
              >
                <Send className="h-3.5 w-3.5" />
                <span>Publish Clip</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto lg:max-h-[calc(100vh-225px)]">
              {inspectorTab === 'captions' ? (
                <CaptionInspector
                  clip={selectedClip}
                  currentTime={currentTime}
                  captionStyle={captionStyle}
                  onStyleChange={setCaptionStyle}
                  onUpdateCaptions={handleUpdateCaptions}
                  onSeekTo={(t) => {
                    setIsPlaying(false);
                    setCurrentTime(t);
                  }}
                  onTranslateCaptions={handleTranslateCaptions}
                  isTranslating={isTranslating}
                  transcriptAvailable={project.transcriptAvailable}
                />
              ) : (
                <PublishInspector
                  project={project}
                  clip={selectedClip}
                  aspectRatio={aspectRatio}
                  captionStyle={captionStyle}
                  connectedAccounts={connectedAccounts}
                  onOpenAccountsView={() => setActiveView('accounts')}
                  onQuickConnectSandbox={(platform) => handleConnectSandbox(platform)}
                  onOptimizeCopy={handleOptimizeCopy}
                  isOptimizingCopy={isOptimizingCopy}
                  onUpdateClipMeta={handleUpdateClipMeta}
                  onPublishClip={handlePublishClip}
                  isPublishing={isPublishing}
                  onViewQueue={() => setActiveView('queue')}
                />
              )}
            </div>
          </aside>
        </main>
      )}

      {activeView === 'captions' && (
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col overflow-x-hidden lg:flex-row">
          <div className="lg:w-[440px] lg:shrink-0 lg:border-r border-white/[0.08]">
            <VideoStage
              project={project}
              clip={selectedClip}
              currentTime={currentTime}
              isPlaying={isPlaying}
              aspectRatio={aspectRatio}
              captionStyle={captionStyle}
              onTimeChange={setCurrentTime}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onSetPlaying={setIsPlaying}
              onAspectRatioChange={setAspectRatio}
              onUpdateClipRange={handleUpdateClipRange}
            />
          </div>
          <div className="flex-1 bg-[#10131A]">
            <CaptionInspector
              clip={selectedClip}
              currentTime={currentTime}
              captionStyle={captionStyle}
              onStyleChange={setCaptionStyle}
              onUpdateCaptions={handleUpdateCaptions}
              onSeekTo={(t) => {
                setIsPlaying(false);
                setCurrentTime(t);
              }}
              onTranslateCaptions={handleTranslateCaptions}
              isTranslating={isTranslating}
              transcriptAvailable={project.transcriptAvailable}
              expandedLayout
            />
          </div>
        </main>
      )}

      {activeView === 'accounts' && (
        <SocialAccountsView
          accounts={connectedAccounts}
          oauthStatus={oauthStatus}
          onStartOAuth={handleStartOAuth}
          onConnectSandbox={handleConnectSandbox}
          onDisconnect={handleDisconnectAccount}
          statusMessage={accountsMessage}
        />
      )}

      {activeView === 'queue' && (
        <PublishQueueView
          jobs={publishJobs}
          onDeleteJob={handleDeleteJob}
          onReturnToStudio={() => setActiveView('studio')}
        />
      )}
    </div>
  );
}
