// The bits of YouTube's IFrame Player API this app uses.
export interface YTPlayer {
  loadVideoById(o: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(sec: number, allowSeekAhead: boolean): void;
  setVolume(v: number): void;
  unMute(): void;
  getCurrentTime(): number;
  getDuration(): number;
  destroy(): void;
}
interface YTNamespace {
  Player: new (el: HTMLElement, o: {
    width?: string | number; height?: string | number; videoId?: string; host?: string; playerVars?: Record<string, string | number>;
    events?: { onReady?: () => void; onStateChange?: (e: { data: number }) => void; onError?: (e: { data: number }) => void };
  }) => YTPlayer;
}
declare global { interface Window { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void } }

export const YT_STATE = { unstarted: -1, ended: 0, playing: 1, paused: 2, buffering: 3, cued: 5 } as const;

let loading: Promise<YTNamespace> | null = null;
export function loadYouTube(): Promise<YTNamespace> {
  loading ??= new Promise<YTNamespace>((resolve, reject) => {
    if (window.YT?.Player) { resolve(window.YT); return; }
    const fail = () => { clearTimeout(slow); s.remove(); loading = null; reject(new Error('Could not load the YouTube player.')); };
    const slow = setTimeout(fail, 15_000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(slow); resolve(window.YT!); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = fail;
    document.head.append(s);
  });
  return loading;
}

export function playerErrorText(code: number): string {
  if (code === 100) return 'This video has been removed or made private.';
  if (code === 101 || code === 150) return 'The owner does not let this video play outside YouTube.';
  if (code === 2) return 'YouTube does not recognise this video.';
  return `YouTube could not play this video (error ${code}).`;
}
