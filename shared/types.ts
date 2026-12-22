// Types shared by the server, the TV, the phones and the admin page.

/** lobby = QR code and queue; upnext = singers called up; singing = the video is on; applause = after the song. */
export type Phase = 'lobby' | 'upnext' | 'singing' | 'applause' | 'finale';
export const PHASES: Phase[] = ['lobby', 'upnext', 'singing', 'applause', 'finale'];

export interface Song {
  title: string;
  artist: string;
  /** Cover art, when the song came from the online search. */
  art: string | null;
}

/** A YouTube video. */
export interface Video {
  id: string;
  title: string;
  channel: string;
  seconds: number | null;
  thumb: string;
}

export type Kind = 'solo' | 'duo';
export type EntryStatus = 'queued' | 'current' | 'done' | 'skipped';

/** One turn at the microphone. */
export interface Entry {
  id: string;
  kind: Kind;
  singers: string[];
  song: Song;
  video: Video | null;
  /** 'auto' = the app's best guess, 'host' = chosen (or approved) in the admin. */
  videoBy: 'auto' | 'host' | null;
  status: EntryStatus;
  /** Position in the queue: lower sings sooner. */
  order: number;
  /** Which phone asked for it (a secret that phone keeps); null when the host added it. */
  device: string | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Claps, hearts and so on sent from phones while they sang. */
  cheers: number;
}

export interface Config {
  title: string;
  /** Songs one phone may have waiting at a time. */
  maxWaiting: number;
  /** New names go ahead of people who have already had a go. */
  fairOrder: boolean;
  /** How long the applause screen stays up before the next singer is called. */
  applauseSec: number;
  /** After the applause, call the next singers up without waiting for the host. */
  autoNext: boolean;
  /** The video fills the whole TV (no names or QR code round the edge). */
  fullVideo: boolean;
  /** Address in the QR code. Empty = the one the server was set up with. */
  publicUrl: string;
}

export interface Meta {
  phase: Phase;
  phaseAt: number;
  currentId: string | null;
  signupsOpen: boolean;
  paused: boolean;
  /** Bumped to make the TV jump: `seekTo` seconds into the song. */
  seek: { n: number; to: number };
  volume: number;
}

export interface PublicEntry {
  id: string;
  kind: Kind;
  singers: string[];
  song: Song;
  /** Roughly how many seconds until they sing; null when it cannot be guessed. */
  waitSec: number | null;
}

export interface NowSinging extends PublicEntry {
  videoId: string | null;
  seconds: number | null;
  cheers: number;
}

/** Everything the TV and the phones know. Never contains a phone's secret. */
export interface PublicState {
  serverTime: number;
  title: string;
  joinUrl: string;
  phase: Phase;
  phaseAt: number;
  signupsOpen: boolean;
  maxWaiting: number;
  now: NowSinging | null;
  queue: PublicEntry[];
  sung: { id: string; singers: string[]; song: Song; cheers: number }[];
  applauseSec: number;
  player: {
    fullVideo: boolean; paused: boolean; seek: { n: number; to: number }; volume: number;
    /** Where the song had got to, so a TV page that reloads carries on from there. */
    resumeAt: number;
  };
}

export type TvPlayerState = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
/** What the TV last said about itself. */
export interface TvStatus {
  connected: boolean;
  player: TvPlayerState;
  at: number;
  time: number;
  duration: number;
  error: string | null;
}

export interface AdminEntry extends Entry {
  /** This video refused to play on the TV or in a preview. */
  blocked: boolean;
  matching: boolean;
}

export interface Overview {
  config: Config;
  meta: Meta;
  joinBase: string;
  entries: AdminEntry[];
  tv: TvStatus;
  youtube: { hasKey: boolean; searchesToday: number; searchLimit: number; error: string | null };
  canUndo: boolean;
  state: PublicState;
}

export interface VideoResult extends Video {
  blocked: boolean;
}

export const CHEERS = ['👏', '❤️', '🔥', '🎄', '😂', '🎤'] as const;

export const names = (singers: string[]) => singers.join(' & ');
export function clock(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
