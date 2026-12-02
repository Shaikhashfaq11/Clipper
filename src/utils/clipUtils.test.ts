import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClipDownloadFilename,
  buildSpokenCaptionsFromTranscript,
  buildTimedWords,
  clampClipRange,
  extractYouTubeVideoId,
  formatDurationBadge,
  formatPreciseTimecode,
  formatTimecode,
  generateSRT,
  generateVTT,
  getActiveCaptionAtTime,
  getFacecamCropBox,
  pickSupportedVideoFormat,
  sanitizeSpokenText,
  validatePublishPayload,
} from './clipUtils';
import type { CaptionSegment, ConnectedAccount } from '../types/studio';

test('extractYouTubeVideoId parses standard, short, shorts, and embed URLs', () => {
  assert.equal(
    extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    'dQw4w9WgXcQ'
  );
  assert.equal(
    extractYouTubeVideoId('https://youtu.be/aircAruvnKk?t=42'),
    'aircAruvnKk'
  );
  assert.equal(
    extractYouTubeVideoId('https://www.youtube.com/shorts/9bZkp7q19f0'),
    '9bZkp7q19f0'
  );
  assert.equal(
    extractYouTubeVideoId('https://m.youtube.com/watch?v=M7lc1UVf-VE&feature=share'),
    'M7lc1UVf-VE'
  );
  assert.equal(
    extractYouTubeVideoId('youtube.com/embed/jNQXAC9IVRw'),
    'jNQXAC9IVRw'
  );
  assert.equal(extractYouTubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
});

test('extractYouTubeVideoId rejects non-YouTube URLs and SSRF payloads', () => {
  assert.equal(extractYouTubeVideoId(''), null);
  assert.equal(extractYouTubeVideoId('http://127.0.0.1:3000/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(extractYouTubeVideoId('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(extractYouTubeVideoId('https://evil-youtube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(extractYouTubeVideoId('javascript:alert(1)'), null);
  assert.equal(extractYouTubeVideoId('https://youtube.com/watch?v=short'), null);
});

test('formatTimecode, formatPreciseTimecode, and formatDurationBadge format accurately', () => {
  assert.equal(formatTimecode(0), '00:00');
  assert.equal(formatTimecode(65), '01:05');
  assert.equal(formatTimecode(3661), '1:01:01');
  assert.equal(formatPreciseTimecode(14.6), '00:14.6');
  assert.equal(formatDurationBadge(42), '42s');
  assert.equal(formatDurationBadge(75), '1m 15s');
});

test('clampClipRange enforces minimum duration and video bounds', () => {
  assert.deepEqual(clampClipRange(-5, 2, 120), { start: 0, end: 5 });
  assert.deepEqual(clampClipRange(118, 130, 120), { start: 115, end: 120 });
  assert.deepEqual(clampClipRange(30, 62.5, 300), { start: 30, end: 62.5 });
});

test('buildTimedWords and getActiveCaptionAtTime track active word and chunking', () => {
  const captions: CaptionSegment[] = [
    {
      id: 'c1',
      start: 10,
      end: 14,
      text: 'Consistency beats raw talent every single day',
    },
  ];

  const words = buildTimedWords(captions[0]);
  assert.equal(words.length, 7);
  assert.equal(words[0].start, 10);
  assert.equal(words[words.length - 1].end, 14);

  const frameEarly = getActiveCaptionAtTime(captions, 10.2, 3);
  assert.ok(frameEarly);
  assert.equal(frameEarly.activeWordIndex, 0);
  assert.equal(frameEarly.visibleWords.length, 3);
  assert.equal(frameEarly.visibleWords[0].word, 'Consistency');

  const frameLate = getActiveCaptionAtTime(captions, 13.8, 3);
  assert.ok(frameLate);
  assert.equal(frameLate.activeWordIndex, 6);
  assert.equal(frameLate.visibleWords[0].word, 'day');

  assert.equal(getActiveCaptionAtTime(captions, 20, 3), null);
});

test('generateSRT and generateVTT output valid relative subtitle files', () => {
  const captions: CaptionSegment[] = [
    { id: '1', start: 60, end: 62.5, text: 'First punchy hook' },
    { id: '2', start: 62.5, end: 65, text: 'Second viral line' },
  ];

  const srt = generateSRT(captions, 60);
  assert.ok(srt.includes('00:00:00,000 --> 00:00:02,500'));
  assert.ok(srt.includes('First punchy hook'));
  assert.ok(srt.includes('00:00:02,500 --> 00:00:05,000'));

  const vtt = generateVTT(captions, 60);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:00.000 --> 00:00:02.500'));
});

test('validatePublishPayload enforces platform connection, title, and schedule rules', () => {
  const connected: ConnectedAccount[] = [
    {
      platform: 'youtube',
      connected: true,
      mode: 'sandbox',
      accountName: 'Creator Channel',
      handle: '@creator',
      avatarUrl: '',
      connectedAt: new Date().toISOString(),
    },
  ];

  const missingPlatform = validatePublishPayload({
    platforms: [],
    connectedAccounts: connected,
    postTitle: 'Great clip',
    clipDuration: 35,
    scheduleMode: 'now',
  });
  assert.equal(missingPlatform.valid, false);

  const unconnectedInsta = validatePublishPayload({
    platforms: ['instagram'],
    connectedAccounts: connected,
    postTitle: 'Great clip',
    clipDuration: 35,
    scheduleMode: 'now',
  });
  assert.equal(unconnectedInsta.valid, false);
  assert.ok(unconnectedInsta.errors[0].includes('Instagram'));

  const validWithWarning = validatePublishPayload({
    platforms: ['youtube'],
    connectedAccounts: connected,
    postTitle: 'Why small creators win in 2026',
    clipDuration: 72,
    scheduleMode: 'now',
  });
  assert.equal(validWithWarning.valid, true);
  assert.equal(validWithWarning.warnings.length, 1);
});

test('sanitizeSpokenText removes music/SFX tags and preserves only streamer speech', () => {
  assert.equal(sanitizeSpokenText('[Music]'), '');
  assert.equal(sanitizeSpokenText('♪ [Applause] ♪'), '');
  assert.equal(sanitizeSpokenText('>> Bhai peeche banda hai [Gunshot] maro!'), 'Bhai peeche banda hai maro!');
  assert.equal(sanitizeSpokenText('(music) Let us go squad!'), 'Let us go squad!');
});

test('buildSpokenCaptionsFromTranscript extracts strictly spoken lines inside clip window', () => {
  const transcript = [
    { start: 5, duration: 3, text: 'Before clip speech' },
    { start: 10, duration: 2.5, text: '[Music]' },
    { start: 12, duration: 3, text: '>> Bhai clutch kar diya!' },
    { start: 15, duration: 3, text: 'Ek aur aa raha hai left se' },
    { start: 40, duration: 3, text: 'After clip speech' },
  ];

  const caps = buildSpokenCaptionsFromTranscript(transcript, 10, 25, 'clip1');
  assert.equal(caps.length, 2);
  assert.equal(caps[0].text, 'Bhai clutch kar diya!');
  assert.equal(caps[0].start, 12);
  assert.equal(caps[1].text, 'Ek aur aa raha hai left se');
  assert.equal(caps[1].start, 15);

  // Empty transcript returns zero fabricated captions
  assert.deepEqual(buildSpokenCaptionsFromTranscript([], 10, 25), []);
});

test('getFacecamCropBox anchors accurately to all four stream corners', () => {
  const bl = getFacecamCropBox('bottom-left', 3, 1920, 1080);
  assert.deepEqual(bl, { sx: 0, sy: 720, sw: 640, sh: 360 });

  const br = getFacecamCropBox('bottom-right', 3, 1920, 1080);
  assert.deepEqual(br, { sx: 1280, sy: 720, sw: 640, sh: 360 });

  const tl = getFacecamCropBox('top-left', 3, 1920, 1080);
  assert.deepEqual(tl, { sx: 0, sy: 0, sw: 640, sh: 360 });

  const tr = getFacecamCropBox('top-right', 3, 1920, 1080);
  assert.deepEqual(tr, { sx: 1280, sy: 0, sw: 640, sh: 360 });

  const trClose = getFacecamCropBox('top-right', 4.8, 1920, 1080);
  assert.deepEqual(trClose, { sx: 1520, sy: 0, sw: 400, sh: 225 });
});

test('pickSupportedVideoFormat prefers MP4 when available and falls back to WebM', () => {
  const mp4Result = pickSupportedVideoFormat((m) => m === 'video/mp4');
  assert.deepEqual(mp4Result, { mimeType: 'video/mp4', ext: 'mp4' });

  const webmResult = pickSupportedVideoFormat((m) => m === 'video/webm;codecs=vp9,opus');
  assert.deepEqual(webmResult, { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' });

  const fallbackResult = pickSupportedVideoFormat(() => false);
  assert.deepEqual(fallbackResult, { mimeType: '', ext: 'webm' });
});

test('buildClipDownloadFilename creates clean safe filenames', () => {
  assert.equal(
    buildClipDownloadFilename('MY FIRST DAY IN VICE CITY | GTA 6!', '9:16', 'mp4'),
    'my-first-day-in-vice-city-gta-6-9x16.mp4'
  );
  assert.equal(buildClipDownloadFilename('!!!', '1:1', 'webm'), 'clipcut-clip-1x1.webm');
});


