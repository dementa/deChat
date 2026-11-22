export type User = {
  id: string;
  username: string;
  name: string;
  /** Profile photo version (served at /api/avatars/<id>?v=<avatar>); null/absent = initials. */
  avatar?: number | null;
};

export type FileMeta = {
  id: string;
  name: string;
  type: string;
  size: number;
  width?: number | null;
  height?: number | null;
  /** Seconds (audio/video). */
  duration?: number | null;
  /** Voice notes: loudness peaks 0–100 for the waveform. */
  waveform?: number[] | null;
};

/** A sticker or GIF. Built-in ones have ids like "b:hi" and live in /public/stickers. */
export type Sticker = { id: string; kind: "sticker" | "gif"; url: string; width?: number | null; height?: number | null };

/** The default sticker pack everyone has. */
export const BUILTIN_STICKERS = ["hi", "lol", "thanks", "love", "omg", "sleepy", "yay", "noway", "missyou", "otw", "goodnight", "fire"] as const;

export const builtinSticker = (name: string): Sticker => ({ id: `b:${name}`, kind: "sticker", url: `/stickers/${name}.svg`, width: 256, height: 256 });

export type Message = {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  createdAt: number;
  file?: FileMeta | null;
  /** Set when the message is a sticker or GIF (then text is empty). */
  sticker?: Sticker | null;
  /** The message this one answers (a short quote of it). */
  replyTo?: ReplyQuote | null;
  /** When the sender last edited the text, if ever. */
  editedAt?: number | null;
  /** Client-only: set while an optimistic send is in flight or failed. */
  status?: "sending" | "failed";
  /** Client-only: local preview URL and upload progress (0–1) for an attachment being sent. */
  localUrl?: string;
  progress?: number;
};

/** Enough of a replied-to message to quote it above the reply. */
export type ReplyQuote = { id: string; senderId: string; text: string; fileType: string | null };

/** How long after sending a message its text can still be edited. */
export const EDIT_WINDOW_MS = 24 * 3600_000;

export type ConversationSummary = {
  id: string;
  /** "group": several people (a room with a chat). Missing on older data means "dm". */
  kind?: "dm" | "group";
  /**
   * The other person in a 1:1 chat. In a group: a stand-in with the group's id and name,
   * so lists can show it like a person.
   */
  other: User;
  /** Group only: everyone in it, me included. */
  members?: User[];
  lastMessage: Message | null;
  lastMessageAt: number;
  unread: number;
  otherLastReadAt: number;
};

/** A group Duet room: several people listening or watching together (no text chat). */
export type DuetRoom = { id: string; name: string; createdBy: string; members: User[] };

/** "youtube": a YouTube video played in YouTube's embedded player; its `fileId` is the YouTube video id. */
export type DuetKind = "audio" | "video" | "youtube";

/** A song or video waiting its turn in a Duet. */
export type QueuedSong = { id: string; fileId: string; title: string; duration: number | null; kind: DuetKind; addedBy: string };

/** Duet: two people listening to (or watching) the same file in a chat, in sync. */
export type Duet = {
  /** The uploaded audio/video file, served at /api/files/<fileId>. */
  fileId: string;
  title: string;
  kind: DuetKind;
  /** Seconds, if known. */
  duration: number | null;
  startedBy: string;
  playing: boolean;
  /** Seconds into the song at `updatedAt`. */
  position: number;
  /** Server clock (ms) when `position` was true. */
  updatedAt: number;
  /** Who made the last play/pause/seek. */
  by: string;
  /** Bumps on every change, so stale updates are ignored. */
  rev: number;
  /** User ids listening right now. */
  listeners: string[];
  /** Up next, in order. */
  queue: QueuedSong[];
};

/** A song or video played (or queued) in a chat's Duet before. */
export type DuetMedia = { fileId: string; title: string; kind: DuetKind; duration: number | null; addedBy: string; at: number };

export const DUET_REACTIONS = ["❤️", "🔥", "😂", "😭", "🕺", "👏"] as const;

/** Chat messages that log a voice call start with this. */
export const CALL_PREFIX = "📞 ";

export type CallEnd = "hangup" | "declined" | "missed" | "busy" | "failed" | "cancelled";

/** Call setup messages relayed between the two phones (WebRTC signaling). */
export type CallSignal =
  | { kind: "invite"; callId: string; conversationId: string; from: User; sdp: string }
  | { kind: "ringing"; callId: string }
  | { kind: "answer"; callId: string; sdp: string }
  /** Mid-call reconnect after a network change (ICE restart). */
  | { kind: "reoffer" | "reanswer"; callId: string; sdp: string }
  | { kind: "ice"; callId: string; candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } }
  | { kind: "end"; callId: string; reason: CallEnd };

export type ServerEvent =
  | { type: "hello"; online: string[] }
  | { type: "presence"; userId: string; online: boolean }
  | { type: "message"; message: Message }
  | { type: "messageEdited"; message: Message }
  | { type: "conversation"; conversation: ConversationSummary }
  | { type: "typing"; conversationId: string; userId: string }
  | { type: "read"; conversationId: string; userId: string; at: number }
  | { type: "circle" }
  | { type: "rooms" }
  | { type: "user"; user: User }
  | { type: "call"; signal: CallSignal }
  | { type: "duet"; conversationId: string; duet: Duet | null; serverNow: number }
  | { type: "duetLibrary"; conversationId: string }
  /** Someone started a Duet, or is calling you in to one you haven't joined. */
  | { type: "duetInvite"; conversationId: string; from: string; title: string; kind: DuetKind }
  | { type: "duetReaction"; conversationId: string; userId: string; emoji: string; id: string }
  | { type: "race"; conversationId: string; race: Race | null; serverNow: number }
  /** The other racer's runner: x, y, facing (1/-1), dead (1/0). */
  | { type: "racePos"; conversationId: string; userId: string; p: [number, number, number, number] }
  | { type: "raceInvite"; conversationId: string; from: string };

/** A Trap Race between the two people in a chat. */
export type Race = {
  conversationId: string;
  players: [string, string];
  /** Index into LEVELS. */
  level: number;
  round: number;
  /** "running" covers the countdown too: the race starts at startAt (server clock). */
  state: "waiting" | "running" | "done";
  ready: string[];
  /** Who has the game open right now. A round starts once both are ready and here. */
  present: string[];
  startAt: number | null;
  winner: string | null;
  /** The winner's time in ms, or null for a forfeit. */
  time: number | null;
  wins: Record<string, number>;
};

/** How someone relates to me: in my circle, a request either way, or a stranger. */
export type Relation = "circle" | "incoming" | "outgoing" | "none";
export type Person = User & { relation: Relation };
export type Circle = { circle: User[]; incoming: User[]; outgoing: User[] };

export const LIMITS = {
  username: /^[a-z0-9_.]{3,20}$/i,
  nameMax: 40,
  passwordMin: 8,
  passwordMax: 200,
  messageMax: 4000,
  avatarMax: 3 * 1024 * 1024,
  stickerMax: 1024 * 1024,
  gifMax: 8 * 1024 * 1024,
  fileMax: 25 * 1024 * 1024,
  /** Songs and videos uploaded for a Duet. */
  duetMax: 2 * 1024 * 1024 * 1024,
  voiceMaxSeconds: 5 * 60,
};
