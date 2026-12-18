export type User = {
  id: string;
  username: string;
  name: string;
  /** Profile photo version (served at /api/avatars/<id>?v=<avatar>); null/absent = initials. */
  avatar?: number | null;
  /** Client-only: their own name, when `name` shows the nickname I gave them. */
  realName?: string;
};

export type FileMeta = {
  /** The stored bytes are end-to-end encrypted (opened on the phone with the key from its message). */
  encrypted?: boolean;
  /** Client-only: key and IV of an end-to-end encrypted file (from its message). */
  e2e?: { k: string; i: string };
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
  /** A photo/video each recipient can open once (the sender can't reopen it). */
  viewOnce?: boolean;
  /** View once: who has opened it so far. */
  openedBy?: string[];
  /** Disappearing: when it goes. */
  expiresAt?: number | null;
  /** Written by the sender's AI stand-in (only the sender is told). */
  byAi?: boolean;
  /** Deleted for everyone (when): only a "This message was deleted" line is left. */
  deletedAt?: number | null;
  /** End-to-end encrypted: the sealed envelope (the server's `text` is then empty). */
  enc?: string | null;
  /** Client-only: this device couldn't open the sealed envelope. */
  locked?: boolean;
  /** Client-only: it was end-to-end encrypted (and has been opened here). */
  sealed?: boolean;
  /** Client-only: already retried once after a key change. */
  retriedKeys?: boolean;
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
/** "Delete for everyone" works on your own messages for this long (group admins: any time). */
export const DELETE_WINDOW_MS = 48 * 3600_000;
/** What a quote of a deleted message says (never the old words, not even from a sealed reply). */
export const DELETED_TEXT = "This message was deleted";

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
  /** Messages up to this time reached their phone (groups: everyone's). Read implies delivered. */
  otherDeliveredAt?: number;
  /** I muted it until then (-1: always; 0/absent: not muted). */
  mutedUntil?: number;
  /** Disappearing messages: new ones vanish after this many seconds (0: off). */
  disappearSecs?: number;
  /** Messages here travel readable (not end-to-end encrypted), e.g. an AI stand-in is on. */
  plain?: boolean;
  /** Only for someone who may use an AI stand-in: is mine on here, and how long it waits (seconds). */
  standin?: { on: boolean; delaySecs: number };
};

/** Disappearing message timers (seconds). */
export const DISAPPEAR_OPTIONS = [
  { secs: 0, label: "Off" },
  { secs: 86_400, label: "24 hours" },
  { secs: 7 * 86_400, label: "7 days" },
  { secs: 90 * 86_400, label: "90 days" },
] as const;

/** Chat notes about settings ("⏱️ Dan turned on disappearing messages…") start with this. */
export const NOTE_PREFIX = "⏱️ ";

/** A group Duet room: several people listening or watching together (no text chat). */
export type DuetRoom = { id: string; name: string; createdBy: string; members: User[] };

/** "youtube": a YouTube video played in YouTube's embedded player; its `fileId` is the YouTube video id. */
/** movie: a video from deChat Movies (fileId is the movie video id, streamed from the library). */
/** audio/video with an http(s) `fileId`: a direct media link played straight from that URL (perfect sync). */
/** "embed": any other link, shown in an embedded web player (oEmbed); `fileId` is the embed URL. Best-effort sync. */
export type DuetKind = "audio" | "video" | "youtube" | "movie" | "embed";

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
  /** Repeat: "all" loops Up next (each finished song goes to the back), "one" replays the current song. */
  repeat?: "off" | "all" | "one";
};

/**
 * A comment in a Duet's live chat. Not part of the chat's messages: it lives only while the Duet
 * runs (in the server's memory, never on disk) and is gone when it ends. In encrypted chats
 * `enc` carries it sealed and `text` is empty on the server; phones open it.
 */
export type DuetComment = {
  id: string;
  userId: string;
  text: string;
  enc: string | null;
  /** The comment this one answers. */
  replyTo: string | null;
  at: number;
};

/** A song or video played (or queued) in a chat's Duet before. */
export type DuetMedia = { fileId: string; title: string; kind: DuetKind; duration: number | null; addedBy: string; at: number };

export const DUET_REACTIONS = ["❤️", "🔥", "😂", "😭", "🕺", "👏"] as const;

/** Chat messages that log a call (voice or video) start with this. */
export const CALL_PREFIX = "📞 ";

export type CallEnd = "hangup" | "declined" | "missed" | "busy" | "failed" | "cancelled";

/** Call setup messages relayed between the two phones (WebRTC signaling). */
export type CallSignal =
  /** video: it started as a video call (camera on). Either person can turn their camera on or off later. */
  | { kind: "invite"; callId: string; conversationId: string; from: User; sdp: string; video?: boolean }
  | { kind: "ringing"; callId: string }
  | { kind: "answer"; callId: string; sdp: string }
  /** Mid-call reconnect after a network change (ICE restart). */
  | { kind: "reoffer" | "reanswer"; callId: string; sdp: string }
  | { kind: "ice"; callId: string; candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } }
  | { kind: "end"; callId: string; reason: CallEnd }
  /** The other person turned their camera on or off. */
  | { kind: "media"; callId: string; camera: boolean };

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
  | { type: "duetComment"; conversationId: string; comment: DuetComment }
  | { type: "race"; conversationId: string; race: Race | null; serverNow: number }
  /** The other racer's runner: x, y, facing (1/-1), dead (1/0). */
  | { type: "racePos"; conversationId: string; userId: string; p: [number, number, number, number] }
  | { type: "raceInvite"; conversationId: string; from: string }
  /** Stories I can see changed (someone posted or deleted one, or viewed mine). */
  | { type: "stories" }
  /** I renamed someone (on another device). */
  | { type: "nicknames" }
  | { type: "wallpapers" }
  /** Someone I chat with set up or replaced their encryption key. */
  | { type: "keys"; userId: string }
  /** Messages reached someone's phone (✓✓). */
  | { type: "delivered"; conversationId: string; userId: string; at: number }
  /** My AI stand-in left me a note. */
  | { type: "standinNote" }
  /** Disappearing messages ran out. */
  | { type: "messagesGone"; conversationId: string; ids: string[] }
  /** A message was deleted for everyone: show the "deleted" line in its place. */
  | { type: "messageDeleted"; conversationId: string; id: string; at: number }
  /** A chat's settings changed (mute, disappearing): fetch it again. */
  | { type: "chatSettings"; conversationId: string };

/** Who can see a story: everyone, my circle, only some of my circle, or my circle except some. */
export type StoryAudience = "global" | "circle" | "only" | "except";

/** A status update (text on a color) or a photo/video, visible for 24 hours. */
export type Story = {
  id: string;
  userId: string;
  kind: "text" | "image" | "video";
  /** The status text, or a photo/video caption. */
  text: string;
  /** Text statuses: index into STORY_BACKGROUNDS. */
  bg: number;
  width: number | null;
  height: number | null;
  /** Videos: seconds. */
  duration: number | null;
  createdAt: number;
  expiresAt: number;
  /** Did I see it yet? (always true for my own) */
  seen: boolean;
  /** Only on my own stories. */
  audience?: StoryAudience;
  people?: string[];
  views?: number;
};

/** One person's stories, oldest first. `official`: deChat's own announcements. */
export type StoryGroup = { user: User; stories: Story[]; inCircle: boolean; official?: boolean };

/** Who official announcements show as. */
export const DECHAT_USER: User = { id: "dechat", username: "dechat", name: "deChat", avatar: null };

export const STORY_BACKGROUNDS = [
  "linear-gradient(135deg,#7f5af0,#2cb1bc)",
  "linear-gradient(135deg,#ff6a88,#ff99ac)",
  "linear-gradient(135deg,#f7971e,#ffd200)",
  "linear-gradient(135deg,#11998e,#38ef7d)",
  "linear-gradient(135deg,#232526,#414345)",
  "linear-gradient(135deg,#4568dc,#b06ab3)",
  "linear-gradient(135deg,#e53935,#e35d5b)",
  "linear-gradient(135deg,#0f2027,#2c5364)",
] as const;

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
export type Relation = "circle" | "incoming" | "outgoing" | "none" | "blocked";
export type Person = User & { relation: Relation };
/** `blocked`: people I blocked (they drop out of the other lists until unblocked). */
export type Circle = { circle: User[]; incoming: User[]; outgoing: User[]; blocked?: User[] };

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
  storyTextMax: 700,
  storyImageMax: 15 * 1024 * 1024,
  storyVideoMax: 60 * 1024 * 1024,
  storyVideoSeconds: 60,
  storyTtlMs: 24 * 3600_000,
};

/**
 * A chat wallpaper (only its owner sees it).
 *  theme  = the color theme's wash (the default)
 *  preset = one of WALLPAPER_PRESETS (gradients and patterns)
 *  color  = a solid color
 *  photo  = my own picture (id from /api/wallpapers/photo)
 * dim: 0–70, darkens it so messages stay readable.
 */
export type Wallpaper = (
  | { kind: "theme"; dim?: number }
  | { kind: "preset"; id: string; dim?: number }
  | { kind: "color"; value: string; dim?: number }
  | { kind: "photo"; id: string; dim?: number }
) & {
  /** Chat theme: the color of my bubbles (theirs turn dark grey so both read well). */
  bubble?: string;
};
