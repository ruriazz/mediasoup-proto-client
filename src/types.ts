// Types for MediaSoup client implementation
import type { Device } from 'mediasoup-client';

// MediaSoup types (simplified)
export interface MediaSoupProducer {
  id: string;
  kind: 'audio' | 'video';
  track: MediaStreamTrack;
  close(): void;
  pause(): Promise<void>;
  resume(): Promise<void>;
  paused: boolean;
}

export interface MediaSoupConsumer {
  id: string;
  producerId: string;
  kind: 'audio' | 'video';
  track: MediaStreamTrack;
  close(): void;
  pause(): Promise<void>;
  resume(): Promise<void>;
  paused: boolean;
}

export interface MediaSoupTransport {
  id: string;
  connectionState: string;
  close(): void;
  produce(options: any): Promise<MediaSoupProducer>;
  consume(options: any): Promise<MediaSoupConsumer>;
  on(event: string, listener: (...args: any[]) => void): void;
}

export interface MediaSoupDevice extends Device {}

export interface Peer {
  id: string;
  name: string;
  joined: boolean;
  producers: Map<string, MediaSoupProducer>;
  consumers: Map<string, MediaSoupConsumer>;
  videoEnabled: boolean;
  audioEnabled: boolean;
  // Screen sharing support
  isScreenSharing: boolean;
  screenProducers: Map<string, MediaSoupProducer>;
  // Active speaker detection
  audioLevel: number;
  isSpeaking: boolean;
  isActiveSpeaker: boolean;
}

export interface RoomState {
  roomId: string;
  peers: Map<string, Peer>;
  localPeer: Peer | null;
  rtpCapabilities: any;
}

export interface MediaTransports {
  producerTransport: MediaSoupTransport | null;
  consumerTransport: MediaSoupTransport | null;
}

export interface MediaStreams {
  localStream: MediaStream | null;
  localVideoTrack: MediaStreamTrack | null;
  localAudioTrack: MediaStreamTrack | null;
  // Screen sharing streams
  screenStream: MediaStream | null;
  screenVideoTrack: MediaStreamTrack | null;
  screenAudioTrack: MediaStreamTrack | null;
}

export interface SocketEvents {
  // Client to Server
  getRouterRtpCapabilities: (callback: (response: any) => void) => void;
  joinRoom: (data: { roomId: string; peerId: string }, callback: (response: any) => void) => void;
  createWebRtcTransport: (data: any, callback: (response: any) => void) => void;
  connectTransport: (data: any, callback: (response: any) => void) => void;
  produce: (data: any, callback: (response: any) => void) => void;
  consume: (data: any, callback: (response: any) => void) => void;
  getProducers: (callback: (response: any) => void) => void;
  pauseProducer: (data: { producerId: string }, callback: (response: any) => void) => void;
  resumeProducer: (data: { producerId: string }, callback: (response: any) => void) => void;
  pauseConsumer: (data: { consumerId: string }, callback: (response: any) => void) => void;
  resumeConsumer: (data: { consumerId: string }, callback: (response: any) => void) => void;
  leaveRoom: () => void;

  // Server to Client
  newPeer: (data: { peerId: string }) => void;
  peerLeft: (data: { peerId: string }) => void;
  newProducer: (data: { peerId: string; producerId: string; kind: string; appData?: any }) => void;
  consumerClosed: (data: { consumerId: string }) => void;
  consumerPaused: (data: { consumerId: string }) => void;
  consumerResumed: (data: { consumerId: string }) => void;
  // Active speaker detection
  activeSpeakerChanged: (data: { activeSpeakerId: string | null; timestamp: number }) => void;
}

export interface ApiResponse<T = any> {
  error?: string;
  data?: T;
  [key: string]: any;
}

export interface ConferenceConfig {
  serverUrl: string;
  iceServers?: RTCIceServer[];
}

export interface UIElements {
  joinForm: HTMLElement;
  conferenceUI: HTMLElement;
  roomIdInput: HTMLInputElement;
  peerIdInput: HTMLInputElement;
  joinBtn: HTMLButtonElement;
  leaveBtn: HTMLButtonElement;
  toggleVideoBtn: HTMLButtonElement;
  toggleAudioBtn: HTMLButtonElement;
  shareScreenBtn: HTMLButtonElement; // New screen sharing button
  localVideo: HTMLVideoElement;
  videoGrid: HTMLElement;
  roomStatus: HTMLElement;
  participantCount: HTMLElement;
  roomIdDisplay: HTMLElement;
  loading: HTMLElement;
  errorToast: HTMLElement;
  successToast: HTMLElement;
  errorMessage: HTMLElement;
  successMessage: HTMLElement;
  closeError: HTMLButtonElement;
  closeSuccess: HTMLButtonElement;
}
