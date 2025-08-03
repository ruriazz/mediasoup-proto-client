// MediaSoup Video Conference Client
import { Device } from 'mediasoup-client';
import { io, Socket } from 'socket.io-client';
import type {
  MediaSoupDevice,
  RoomState,
  MediaTransports,
  MediaStreams,
  ApiResponse,
  ConferenceConfig,
  MediaSoupConsumer,
  MediaSoupTransport
} from './types';
import {
  NotificationManager,
  LoadingManager,
  VideoGridManager,
  generateRandomId,
  formatParticipantCount
} from './utils';
import { MEDIA_CONSTRAINTS, SCREEN_CONSTRAINTS, SIMULCAST_ENCODINGS, ACTIVE_SPEAKER } from './config';

export class MediaSoupClient {
  private device: MediaSoupDevice;
  private socket: Socket;
  private roomState: RoomState;
  private transports: MediaTransports;
  private streams: MediaStreams;
  private notifications: NotificationManager;
  private loading: LoadingManager;
  private videoGrid: VideoGridManager;

  // Screen sharing state
  private isScreenSharing = false;

  // Optimized active speaker detection
  private timers = {
    audioLevel: null as number | null,
    audioReport: null as number | null,
    debounce: null as number | null,
    batch: null as number | null,
    throttle: null as number | null
  };
  
  private audioContext: AudioContext | null = null;
  private audioAnalyser: AnalyserNode | null = null;
  private activeSpeakerState = {
    lastReportedLevel: 0,
    lastReportTime: 0,
    silenceStartTime: 0,
    isCurrentlySpeaking: false,
    speakingStartTime: 0,
    participantCount: 0,
    lastThrottleTime: 0
  };

  // Optimized batching
  private pendingReports: Array<{ audioLevel: number, timestamp: number }> = [];
  private stateChangeBuffer: Array<{
    isSpeaking: boolean;
    audioLevel: number;
    timestamp: number;
  }> = [];

  private elements: {
    joinForm: HTMLElement;
    conferenceUI: HTMLElement;
    roomIdInput: HTMLInputElement;
    peerIdInput: HTMLInputElement;
    joinBtn: HTMLButtonElement;
    leaveBtn: HTMLButtonElement;
    toggleVideoBtn: HTMLButtonElement;
    toggleAudioBtn: HTMLButtonElement;
    shareScreenBtn: HTMLButtonElement;
    localVideo: HTMLVideoElement;
    roomStatus: HTMLElement;
    participantCount: HTMLElement;
    roomIdDisplay: HTMLElement;
  };

  constructor(config: ConferenceConfig) {
    this.device = new Device();
    // Don't connect to socket immediately, connect when needed
    this.socket = io(config.serverUrl, { autoConnect: false });

    this.roomState = {
      roomId: '',
      peers: new Map(),
      localPeer: null,
      rtpCapabilities: null
    };
    this.transports = {
      producerTransport: null,
      consumerTransport: null
    };
    this.streams = {
      localStream: null,
      localVideoTrack: null,
      localAudioTrack: null,
      screenStream: null,
      screenVideoTrack: null,
      screenAudioTrack: null
    };
    this.notifications = new NotificationManager();
    this.loading = new LoadingManager();
    this.videoGrid = new VideoGridManager();
    this.elements = this.getUIElements();
    this.setupEventListeners();
    this.exposeDebugMethods();
    this.setupSocketEventListeners();
    this.setupVisibilityOptimization();
  }

  private getUIElements() {
    return {
      joinForm: document.getElementById('join-form')!,
      conferenceUI: document.getElementById('conference-ui')!,
      roomIdInput: document.getElementById('room-id') as HTMLInputElement,
      peerIdInput: document.getElementById('peer-id') as HTMLInputElement,
      joinBtn: document.getElementById('join-btn') as HTMLButtonElement,
      leaveBtn: document.getElementById('leave-btn') as HTMLButtonElement,
      toggleVideoBtn: document.getElementById('toggle-video') as HTMLButtonElement,
      toggleAudioBtn: document.getElementById('toggle-audio') as HTMLButtonElement,
      shareScreenBtn: document.getElementById('share-screen') as HTMLButtonElement,
      localVideo: document.getElementById('local-video') as HTMLVideoElement,
      roomStatus: document.getElementById('room-status')!,
      participantCount: document.getElementById('participant-count')!,
      roomIdDisplay: document.getElementById('room-id-display')!,
    };
  }

  private setupEventListeners() {
    // Only setup non-join related event listeners here
    // Join button is handled in main.ts to avoid duplication
    this.elements.leaveBtn.addEventListener('click', () => this.handleLeaveRoom());
    this.elements.toggleVideoBtn.addEventListener('click', () => this.toggleVideo());
    this.elements.toggleAudioBtn.addEventListener('click', () => this.toggleAudio());
    this.elements.shareScreenBtn.addEventListener('click', () => this.toggleScreenShare());

    // Set default peer name if empty
    if (!this.elements.peerIdInput.value) {
      this.elements.peerIdInput.value = `User-${generateRandomId(4)}`;
    }
  }

  private setupSocketEventListeners() {
    this.socket.on('disconnect', () => {
      this.notifications.showError('Disconnected from server');
      this.updateConnectionStatus(false);
    });

    this.socket.on('newPeer', (data) => this.handleNewPeer(data.peerId));
    this.socket.on('peerLeft', (data) => this.handlePeerLeft(data.peerId));
    this.socket.on('newProducer', (data) => this.handleNewProducer(data.peerId, data.producerId, data.kind, data.appData));
    this.socket.on('consumerClosed', (data) => this.handleConsumerClosed(data.consumerId));
    this.socket.on('consumerPaused', (data) => this.handleConsumerPaused(data.consumerId));
    this.socket.on('consumerResumed', (data) => this.handleConsumerResumed(data.consumerId));
    // Active Speaker Detection
    this.socket.on('activeSpeakerChanged', (data) => this.handleActiveSpeakerChanged(data.activeSpeakerId, data.timestamp));
  }

  async initialize(): Promise<void> {
    try {
      this.loading.show();

      // Connect to websocket server
      this.socket.connect();

      // Wait for socket connection
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Connection timeout'));
        }, 10000); // 10 second timeout

        this.socket.on('connect', () => {
          clearTimeout(timeout);
          console.log('Connected to server');
          resolve();
        });

        this.socket.on('connect_error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
      });

      this.loading.hide();
      this.notifications.showSuccess('Connected to server');

      // Now proceed with joining the room
      await this.handleJoinRoom();

    } catch (error) {
      this.loading.hide();
      this.notifications.showError('Failed to connect to server');
      throw error;
    }
  }

  private async loadDevice(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.emit('getRouterRtpCapabilities', { roomId: this.roomState.roomId }, async (response: ApiResponse) => {
        try {
          if (response.error) throw new Error(response.error);
          await this.device.load({ routerRtpCapabilities: response.rtpCapabilities });
          this.roomState.rtpCapabilities = response.rtpCapabilities;
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  public async handleJoinRoom(): Promise<void> {
    const roomId = this.elements.roomIdInput.value.trim();
    const peerId = this.elements.peerIdInput.value.trim();

    if (!roomId || !peerId) {
      this.notifications.showError('Please enter both Room ID and your name');
      return;
    }

    try {
      this.loading.show();
      this.elements.joinBtn.disabled = true;
      this.roomState.roomId = roomId;

      await this.loadDevice();
      await this.getUserMedia();
      await this.joinRoom(roomId, peerId);

      this.createLocalPeer(peerId);

      await this.createSendTransport();
      await this.createReceiveTransport();
      await this.startProducingWithSimulcast();
      await this.startConsuming();

      this.showConferenceUI(roomId);
      this.updateConnectionStatus(true);
      this.loading.hide();
      this.notifications.showSuccess(`Joined room: ${roomId}`);
    } catch (error) {
      this.loading.hide();
      this.elements.joinBtn.disabled = false;
      this.notifications.showError(`Failed to join room: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  private async getUserMedia(): Promise<void> {
    try {
      this.streams.localStream = await navigator.mediaDevices.getUserMedia(MEDIA_CONSTRAINTS);
      this.streams.localVideoTrack = this.streams.localStream.getVideoTracks()[0];
      this.streams.localAudioTrack = this.streams.localStream.getAudioTracks()[0];
      this.elements.localVideo.srcObject = this.streams.localStream;
    } catch (error) {
      throw new Error('Failed to access camera/microphone. Please check permissions.');
    }
  }

  private async joinRoom(roomId: string, peerId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.emit('joinRoom', { roomId, peerId }, (response: ApiResponse) => {
        if (response.error) reject(new Error(response.error));
        else {
          this.roomState.roomId = roomId;
          resolve();
        }
      });
    });
  }

  private createLocalPeer(peerId: string): void {
    this.roomState.localPeer = {
      id: peerId,
      name: peerId,
      joined: true,
      producers: new Map(),
      consumers: new Map(),
      videoEnabled: true,
      audioEnabled: true,
      // New properties for enhanced features
      isScreenSharing: false,
      screenProducers: new Map(),
      audioLevel: 0,
      isSpeaking: false,
      isActiveSpeaker: false
    };
  }

  private async createSendTransport(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.emit('createWebRtcTransport', {
        producing: true,
        consuming: false,
        sctpCapabilities: this.device.sctpCapabilities
      }, async (response: ApiResponse) => {
        try {
          if (response.error) throw new Error(response.error);

          const transport = this.device.createSendTransport({
            id: response.id,
            iceParameters: response.iceParameters,
            iceCandidates: response.iceCandidates,
            dtlsParameters: response.dtlsParameters,
            sctpParameters: response.sctpParameters
          });

          transport.on('connect', async ({ dtlsParameters }, callback, errback) => {
            this.socket.emit('connectTransport', {
              transportId: transport.id,
              dtlsParameters
            }, (response: ApiResponse) => {
              if (response.error) {
                errback(new Error(response.error));
              } else {
                callback();
              }
            });
          });

          this.transports.producerTransport = transport as any;
          this.setupTransportEvents(this.transports.producerTransport!, true);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  private setupTransportEvents(transport: MediaSoupTransport, isProducer: boolean): void {
    transport.on('connect', async ({ dtlsParameters }, callback, errback) => {
      try {
        this.socket.emit('connectTransport', {
          transportId: transport.id,
          dtlsParameters
        }, (response: ApiResponse) => {
          if (response.error) errback(new Error(response.error));
          else callback();
        });
      } catch (error) {
        errback(error);
      }
    });

    if (isProducer) {
      transport.on('produce', async ({ kind, rtpParameters }, callback, errback) => {
        try {
          this.socket.emit('produce', {
            transportId: transport.id,
            kind,
            rtpParameters
          }, (response: ApiResponse) => {
            if (response.error) errback(new Error(response.error));
            else callback({ id: response.id });
          });
        } catch (error) {
          errback(error);
        }
      });
    }
  }

  private async createReceiveTransport(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.emit('createWebRtcTransport', {
        producing: false,
        consuming: true,
        sctpCapabilities: this.device.sctpCapabilities
      }, async (response: ApiResponse) => {
        try {
          if (response.error) throw new Error(response.error);

          const transport = this.device.createRecvTransport({
            id: response.id,
            iceParameters: response.iceParameters,
            iceCandidates: response.iceCandidates,
            dtlsParameters: response.dtlsParameters,
            sctpParameters: response.sctpParameters
          });

          transport.on('connect', async ({ dtlsParameters }, callback, errback) => {
            this.socket.emit('connectTransport', {
              transportId: transport.id,
              dtlsParameters
            }, (response: ApiResponse) => {
              if (response.error) {
                errback(new Error(response.error));
              } else {
                callback();
              }
            });
          });

          this.transports.consumerTransport = transport as any;
          this.setupTransportEvents(this.transports.consumerTransport!, false);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  private async startConsuming(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.emit('getProducers', async (response: ApiResponse) => {
        try {
          if (response.error) throw new Error(response.error);
          const { producers } = response;

          if (!this.transports.consumerTransport) {
            await this.createReceiveTransport();
          }

          if (producers.length > 0) {
            for (const producer of producers) {
              try {
                await this.consumeProducer(producer.producerId, producer.peerId);
              } catch (error) {
                console.error(`Failed to consume producer from peer ${producer.peerId}:`, error);

                if (error instanceof Error && error.message.includes('Transport not connected')) {
                  await new Promise(resolve => setTimeout(resolve, 2000));

                  try {
                    await this.consumeProducer(producer.producerId, producer.peerId);
                  } catch (retryError) {
                    console.error(`Retry failed for peer ${producer.peerId}:`, retryError);
                  }
                }
              }
            }
          }

          resolve();
        } catch (error) {
          console.error('Error in startConsuming:', error);
          reject(error);
        }
      });
    });
  }

  private async consumeProducer(producerId: string, peerId: string): Promise<void> {
    if (!this.transports.consumerTransport) {
      await this.createReceiveTransport();
    }

    return new Promise((resolve, reject) => {
      this.socket.emit('consume', {
        producerId,
        rtpCapabilities: this.device.rtpCapabilities,
        transportId: this.transports.consumerTransport!.id
      }, async (response: ApiResponse) => {
        try {
          if (response.error) {
            throw new Error(response.error);
          }

          const consumer = await this.transports.consumerTransport!.consume({
            id: response.id,
            producerId: response.producerId,
            kind: response.kind,
            rtpParameters: response.rtpParameters
          }) as any;

          let peer = this.roomState.peers.get(peerId);
          if (!peer) {
            peer = {
              id: peerId,
              name: peerId,
              joined: true,
              producers: new Map(),
              consumers: new Map(),
              videoEnabled: true,
              audioEnabled: true,
              // New properties for enhanced features
              isScreenSharing: false,
              screenProducers: new Map(),
              audioLevel: 0,
              isSpeaking: false,
              isActiveSpeaker: false
            };
            this.roomState.peers.set(peerId, peer);
          }
          peer.consumers.set(consumer.id, consumer);
          this.handleConsumerTrack(peerId, consumer);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  private handleConsumerTrack(peerId: string, consumer: MediaSoupConsumer): void {
    const peer = this.roomState.peers.get(peerId);
    if (!peer) return;

    let videoElement = document.getElementById(`video-${peerId}`) as HTMLVideoElement;
    let stream: MediaStream;

    if (!videoElement) {
      stream = new MediaStream();
      videoElement = this.videoGrid.addVideoElement(peerId, peer.name, stream);
    } else {
      stream = videoElement.srcObject as MediaStream;
      if (!stream) {
        stream = new MediaStream();
        videoElement.srcObject = stream;
      }
    }

    stream.addTrack(consumer.track);
    videoElement.srcObject = stream;

    this.resumeConsumer(consumer.id).then(() => {
      this.setupVideoPlayback(videoElement, stream, peerId);
    }).catch((error) => {
      console.error(`Failed to resume consumer for ${peerId}:`, error);
    });

    this.updateParticipantCount();
  }

  private setupVideoPlayback(videoElement: HTMLVideoElement, stream: MediaStream, peerId: string): void {
    if (!videoElement || typeof videoElement.play !== 'function') {
      console.error(`Invalid video element for ${peerId}`);
      return;
    }

    const playVideo = async (attempt = 1) => {
      try {
        videoElement.autoplay = true;
        videoElement.playsInline = true;

        if (videoElement.srcObject !== stream) {
          videoElement.srcObject = stream;
        }

        await videoElement.play();

        const isLocal = videoElement.dataset.peerType === 'local';
        videoElement.muted = isLocal;
        if (!isLocal) {
          videoElement.volume = 1.0;
        }

      } catch (error) {
        if (attempt < 3) {
          setTimeout(() => playVideo(attempt + 1), 500);
        } else {
          console.error(`Failed to play video for ${peerId} after 3 attempts`);
        }
      }
    };

    setTimeout(() => playVideo(), 100);
  }

  private handleNewPeer(peerId: string): void {
    if (!this.roomState.peers.has(peerId)) {
      this.roomState.peers.set(peerId, {
        id: peerId,
        name: peerId,
        joined: true,
        producers: new Map(),
        consumers: new Map(),
        videoEnabled: true,
        audioEnabled: true,
        // New properties for enhanced features
        isScreenSharing: false,
        screenProducers: new Map(),
        audioLevel: 0,
        isSpeaking: false,
        isActiveSpeaker: false
      });
      this.updateParticipantCount();
    }
  }

  private handlePeerLeft(peerId: string): void {
    const peer = this.roomState.peers.get(peerId);
    if (peer) {
      peer.consumers.forEach(consumer => consumer.close());
      this.roomState.peers.delete(peerId);
      this.videoGrid.removeVideoElement(peerId);
      this.updateParticipantCount();
    }
  }

  private async handleNewProducer(peerId: string, producerId: string, kind: string, _appData?: any): Promise<void> {
    try {
      if (!this.transports.consumerTransport) {
        await this.createReceiveTransport();
      }

      await this.consumeProducer(producerId, peerId);
    } catch (error) {
      console.error(`Failed to handle new producer [${kind}] from peer ${peerId}:`, error);
    }
  }

  private handleConsumerClosed(consumerId: string): void {
    for (const [peerId, peer] of this.roomState.peers) {
      if (peer.consumers.has(consumerId)) {
        peer.consumers.get(consumerId)!.close();
        peer.consumers.delete(consumerId);
        if (peer.consumers.size === 0) this.videoGrid.removeVideoElement(peerId);
        break;
      }
    }
  }

  private handleConsumerPaused(consumerId: string): void {
    console.log(`Consumer ${consumerId} paused`);
  }

  private handleConsumerResumed(consumerId: string): void {
    console.log(`Consumer ${consumerId} resumed`);
  }

  private async toggleVideo(): Promise<void> {
    if (!this.roomState.localPeer || !this.streams.localVideoTrack) return;
    const isEnabled = this.streams.localVideoTrack.enabled;
    this.streams.localVideoTrack.enabled = !isEnabled;
    this.roomState.localPeer.videoEnabled = !isEnabled;
    this.elements.toggleVideoBtn.classList.toggle('active', !isEnabled);
    this.elements.toggleVideoBtn.classList.toggle('inactive', isEnabled);
    this.videoGrid.updateVideoMuteStatus(
      this.roomState.localPeer.id,
      isEnabled,
      !this.roomState.localPeer.audioEnabled
    );
  }

  private async toggleAudio(): Promise<void> {
    if (!this.roomState.localPeer || !this.streams.localAudioTrack) return;
    const isEnabled = this.streams.localAudioTrack.enabled;
    this.streams.localAudioTrack.enabled = !isEnabled;
    this.roomState.localPeer.audioEnabled = !isEnabled;
    this.elements.toggleAudioBtn.classList.toggle('active', !isEnabled);
    this.elements.toggleAudioBtn.classList.toggle('inactive', isEnabled);
    this.videoGrid.updateVideoMuteStatus(
      this.roomState.localPeer.id,
      !this.roomState.localPeer.videoEnabled,
      isEnabled
    );
  }

  private async toggleScreenShare(): Promise<void> {
    try {
      if (this.isScreenSharing) {
        await this.stopScreenShare();
      } else {
        await this.startScreenShare();
      }
    } catch (error) {
      this.notifications.showError(`Screen share failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  private async startScreenShare(): Promise<void> {
    try {
      // Get screen capture stream
      this.streams.screenStream = await navigator.mediaDevices.getDisplayMedia(SCREEN_CONSTRAINTS);
      this.streams.screenVideoTrack = this.streams.screenStream.getVideoTracks()[0];
      this.streams.screenAudioTrack = this.streams.screenStream.getAudioTracks()[0];

      // Handle screen share ending
      this.streams.screenVideoTrack.addEventListener('ended', () => {
        this.stopScreenShare();
      });

      if (!this.transports.producerTransport) {
        throw new Error('Producer transport not available');
      }

      // Produce screen video with specific encodings
      const videoProducer = await this.transports.producerTransport.produce({
        track: this.streams.screenVideoTrack,
        encodings: SIMULCAST_ENCODINGS,
        appData: { source: 'screen', isScreenShare: true }
      }) as any;

      // Produce screen audio if available
      let audioProducer;
      if (this.streams.screenAudioTrack) {
        audioProducer = await this.transports.producerTransport.produce({
          track: this.streams.screenAudioTrack,
          appData: { source: 'screenAudio', isScreenShare: true }
        }) as any;
      }

      // Store producers
      if (this.roomState.localPeer) {
        this.roomState.localPeer.screenProducers.set(videoProducer.id, videoProducer);
        if (audioProducer) {
          this.roomState.localPeer.screenProducers.set(audioProducer.id, audioProducer);
        }
        this.roomState.localPeer.isScreenSharing = true;
      }

      this.isScreenSharing = true;
      this.updateScreenShareButton();
      this.notifications.showSuccess('Screen sharing started');

    } catch (error) {
      throw new Error(`Failed to start screen share: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  private async stopScreenShare(): Promise<void> {
    try {
      // Stop screen tracks
      if (this.streams.screenVideoTrack) {
        this.streams.screenVideoTrack.stop();
        this.streams.screenVideoTrack = null;
      }
      if (this.streams.screenAudioTrack) {
        this.streams.screenAudioTrack.stop();
        this.streams.screenAudioTrack = null;
      }
      if (this.streams.screenStream) {
        this.streams.screenStream.getTracks().forEach(track => track.stop());
        this.streams.screenStream = null;
      }

      // Close screen producers
      if (this.roomState.localPeer) {
        for (const producer of this.roomState.localPeer.screenProducers.values()) {
          producer.close();
        }
        this.roomState.localPeer.screenProducers.clear();
        this.roomState.localPeer.isScreenSharing = false;
      }

      this.isScreenSharing = false;
      this.updateScreenShareButton();
      this.notifications.showSuccess('Screen sharing stopped');

    } catch (error) {
      throw new Error(`Failed to stop screen share: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  private updateScreenShareButton(): void {
    if (this.isScreenSharing) {
      this.elements.shareScreenBtn.classList.add('sharing');
      this.elements.shareScreenBtn.title = 'Stop Screen Share';
    } else {
      this.elements.shareScreenBtn.classList.remove('sharing');
      this.elements.shareScreenBtn.title = 'Share Screen';
    }
  }

  // Active Speaker Detection functionality
  private async initializeActiveSpeakerDetection(): Promise<void> {
    try {
      // Enable active speaker detection on server
      this.socket.emit('enableActiveSpeakerDetection', (response: ApiResponse) => {
        if (response.error) {
          console.error('Failed to enable active speaker detection:', response.error);
          return;
        }

        // Start monitoring audio levels
        this.startAudioLevelMonitoring();
      });

    } catch (error) {
      console.error('Failed to initialize active speaker detection:', error);
    }
  }

  private startAudioLevelMonitoring(): void {
    if (!this.streams.localAudioTrack || this.timers.audioLevel) return;

    try {
      // Create audio context for analysis
      this.audioContext = new AudioContext();
      const source = this.audioContext.createMediaStreamSource(new MediaStream([this.streams.localAudioTrack]));
      this.audioAnalyser = this.createOptimizedAudioAnalyser();
      source.connect(this.audioAnalyser);

      // Track participant count for adaptive reporting
      this.activeSpeakerState.participantCount = this.roomState.peers.size + 1; // +1 for local peer

      // Start monitoring (local analysis only)
      this.timers.audioLevel = window.setInterval(() => {
        this.updateLocalAudioLevel();
      }, ACTIVE_SPEAKER.ANALYSIS_INTERVAL);

      // Start adaptive reporting to server
      this.startAdaptiveReporting();

      // Setup visibility optimization to save CPU when tab is hidden
      this.setupVisibilityOptimization();

    } catch (error) {
      console.error('Failed to start audio level monitoring:', error);
    }
  }

  private createOptimizedAudioAnalyser(): AnalyserNode {
    const analyser = this.audioContext!.createAnalyser();
    // Optimized settings for performance
    analyser.fftSize = 128; // Smaller FFT size for better performance
    analyser.smoothingTimeConstant = 0.8; // Smoother readings
    return analyser;
  }

  private startAdaptiveReporting(): void {
    // Start heartbeat timer for periodic health checks
    this.timers.audioReport = window.setInterval(() => {
      this.sendHeartbeat();
    }, ACTIVE_SPEAKER.HEARTBEAT_INTERVAL);

    console.log('Advanced smart reporting initialized - event-driven with heartbeat');
  }

  private sendHeartbeat(): void {
    if (!this.roomState.localPeer) return;

    // Send periodic heartbeat with current state
    const currentLevel = this.roomState.localPeer.audioLevel || 0;

    this.socket.emit('reportAudioLevel', {
      audioLevel: currentLevel,
      isHeartbeat: true,
      participantCount: this.activeSpeakerState.participantCount
    });
  }

  // Performance optimization: pause monitoring when tab is not visible
  private setupVisibilityOptimization(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        // Pause frequent audio level checking when tab is hidden
        if (this.timers.audioLevel) {
          clearInterval(this.timers.audioLevel);
          this.timers.audioLevel = null;
        }
      } else if (this.audioAnalyser && !this.timers.audioLevel) {
        // Resume when tab becomes visible again
        this.timers.audioLevel = window.setInterval(() => {
          this.updateLocalAudioLevel();
        }, ACTIVE_SPEAKER.ANALYSIS_INTERVAL);
      }
    });
  }

  // Smart reporting - ADVANCED with throttling, debouncing, and batching
  private smartReportAudioLevel(): void {
    if (!this.audioAnalyser || !this.roomState.localPeer) return;

    const currentAudioLevel = this.roomState.localPeer.audioLevel || 0;
    const now = Date.now();
    const isCurrentlySpeaking = currentAudioLevel > ACTIVE_SPEAKER.AUDIO_LEVEL_THRESHOLD;

    // Update participant count for adaptive behavior
    this.activeSpeakerState.participantCount = this.roomState.peers.size + 1;

    // Check time since last report for throttling
    const timeSinceLastReport = now - this.activeSpeakerState.lastReportTime;

    // 1. DEBOUNCING: Prevent rapid state changes
    this.handleSpeakingStateDebounce(isCurrentlySpeaking, currentAudioLevel, now, timeSinceLastReport);
  }

  // DEBOUNCING: Smooth out rapid state changes
  private handleSpeakingStateDebounce(isCurrentlySpeaking: boolean, audioLevel: number, timestamp: number, timeSinceLastReport: number): void {
    // Clear existing debounce timer
    if (this.timers.debounce) {
      clearTimeout(this.timers.debounce);
    }

    // Add to state buffer
    this.stateChangeBuffer.push({
      isSpeaking: isCurrentlySpeaking,
      audioLevel,
      timestamp
    });

    // Debounce the state change - adaptive delay based on report timing
    const adaptiveDelay = timeSinceLastReport < ACTIVE_SPEAKER.MAX_REPORT_FREQUENCY
      ? ACTIVE_SPEAKER.DEBOUNCE_DELAY * 2  // Longer delay if we just reported
      : ACTIVE_SPEAKER.DEBOUNCE_DELAY;

    this.timers.debounce = window.setTimeout(() => {
      this.processDebouncedStateChange();
    }, adaptiveDelay);
  }

  // Process debounced state changes
  private processDebouncedStateChange(): void {
    if (this.stateChangeBuffer.length === 0) return;

    // Get the most recent state and average audio level
    const recentStates = this.stateChangeBuffer.slice(-3); // Last 3 states
    const avgAudioLevel = recentStates.reduce((sum, state) => sum + state.audioLevel, 0) / recentStates.length;
    const latestState = recentStates[recentStates.length - 1];
    const isCurrentlySpeaking = latestState.isSpeaking;

    // Check for confirmed state change
    const stateChanged = isCurrentlySpeaking !== this.activeSpeakerState.isCurrentlySpeaking;
    const now = Date.now();

    // 2. MINIMUM DURATION VALIDATION
    if (stateChanged) {
      if (isCurrentlySpeaking) {
        // Started speaking - check minimum silence duration
        const silenceDuration = this.activeSpeakerState.silenceStartTime > 0 ? now - this.activeSpeakerState.silenceStartTime : Infinity;
        if (silenceDuration < ACTIVE_SPEAKER.MIN_SILENCE_DURATION) {
          this.clearStateBuffer();
          return; // Too quick transition from silence
        }
        this.activeSpeakerState.speakingStartTime = now;
      } else {
        // Stopped speaking - check minimum speaking duration  
        const speakingDuration = this.activeSpeakerState.speakingStartTime > 0 ? now - this.activeSpeakerState.speakingStartTime : 0;
        if (speakingDuration < ACTIVE_SPEAKER.MIN_SPEAKING_DURATION) {
          this.clearStateBuffer();
          return; // Too quick speaking burst
        }
        this.activeSpeakerState.silenceStartTime = now;
      }
    }

    // 3. THROTTLING: Limit report frequency
    this.handleThrottledReporting(isCurrentlySpeaking, avgAudioLevel, stateChanged, now);
    this.clearStateBuffer();
  }

  // THROTTLING: Limit maximum report frequency
  private handleThrottledReporting(isCurrentlySpeaking: boolean, audioLevel: number, stateChanged: boolean, timestamp: number): void {
    const timeSinceLastThrottle = timestamp - this.activeSpeakerState.lastThrottleTime;

    // Conditions for immediate reporting (bypass throttling)
    const shouldReportImmediately =
      stateChanged || // State change is always important
      (timeSinceLastThrottle > ACTIVE_SPEAKER.HEARTBEAT_INTERVAL); // Heartbeat

    // Conditions for throttled reporting
    const shouldThrottle =
      !shouldReportImmediately &&
      timeSinceLastThrottle < ACTIVE_SPEAKER.MAX_REPORT_FREQUENCY &&
      Math.abs(audioLevel - this.activeSpeakerState.lastReportedLevel) > ACTIVE_SPEAKER.SIGNIFICANT_CHANGE_THRESHOLD;

    if (shouldReportImmediately) {
      this.executeBatchedReport(isCurrentlySpeaking, audioLevel, timestamp);
    } else if (shouldThrottle) {
      // 4. BATCHING: Collect reports for later sending
      this.addToBatch(isCurrentlySpeaking, audioLevel, timestamp);
    }
  }

  // BATCHING: Collect multiple reports and send together
  private addToBatch(isCurrentlySpeaking: boolean, audioLevel: number, timestamp: number): void {
    // Add to pending reports
    this.pendingReports.push({ audioLevel, timestamp });

    // Clear existing batch timer
    if (this.timers.batch) {
      clearTimeout(this.timers.batch);
    }

    // Send batch after delay or when batch is full
    if (this.pendingReports.length >= 3 || !ACTIVE_SPEAKER.BATCH_REPORTS) {
      this.processBatch(isCurrentlySpeaking);
    } else {
      this.timers.batch = window.setTimeout(() => {
        this.processBatch(isCurrentlySpeaking);
      }, ACTIVE_SPEAKER.BATCH_DELAY);
    }
  }

  // Process and send batched reports
  private processBatch(isCurrentlySpeaking: boolean): void {
    if (this.pendingReports.length === 0) return;

    // Calculate average of batched reports
    const avgAudioLevel = this.pendingReports.reduce((sum, report) => sum + report.audioLevel, 0) / this.pendingReports.length;
    const latestTimestamp = Math.max(...this.pendingReports.map(r => r.timestamp));

    this.executeBatchedReport(isCurrentlySpeaking, avgAudioLevel, latestTimestamp);
    this.pendingReports = [];
  }

  // Execute the actual report to server
  private executeBatchedReport(isCurrentlySpeaking: boolean, audioLevel: number, timestamp: number): void {
    // Adaptive reporting based on room size
    const participantCount = this.roomState.peers.size + 1;
    const isLargeRoom = participantCount > ACTIVE_SPEAKER.MAX_PARTICIPANTS_REAL_TIME;

    // Skip reporting for large rooms unless it's a significant event
    if (isLargeRoom && !isCurrentlySpeaking && audioLevel < ACTIVE_SPEAKER.SIGNIFICANT_CHANGE_THRESHOLD * 2) {
      return;
    }

    // Send to server
    this.socket.emit('reportAudioLevel', {
      audioLevel,
      timestamp,
      isStateChange: isCurrentlySpeaking !== this.activeSpeakerState.isCurrentlySpeaking,
      participantCount
    });

    // Update tracking variables
    this.activeSpeakerState.lastReportedLevel = audioLevel;
    this.activeSpeakerState.lastReportTime = timestamp;
    this.activeSpeakerState.lastThrottleTime = timestamp;
    this.activeSpeakerState.isCurrentlySpeaking = isCurrentlySpeaking;

    // Debug logging
    if (ACTIVE_SPEAKER.BATCH_REPORTS) {
      console.log(`Audio report: ${isCurrentlySpeaking ? 'Speaking' : 'Silent'}, Level: ${audioLevel.toFixed(3)}`);
    }
  }

  // Utility methods
  private clearStateBuffer(): void {
    this.stateChangeBuffer = [];
  }

  private clearAllTimers(): void {
    Object.entries(this.timers).forEach(([key, timerId]) => {
      if (timerId) {
        if (key === 'audioLevel' || key === 'audioReport') {
          clearInterval(timerId);
        } else {
          clearTimeout(timerId);
        }
        this.timers[key as keyof typeof this.timers] = null;
      }
    });
  }

  // Debounced audio level calculation
  private calculateAudioLevel(dataArray: Uint8Array): number {
    // Use RMS (Root Mean Square) instead of simple average for better accuracy
    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) {
      const amplitude = dataArray[i] / 255;
      sum += amplitude * amplitude;
    }

    const rms = Math.sqrt(sum / dataArray.length);

    // Apply logarithmic scaling for more natural volume perception
    return Math.min(1, rms * 2); // Scale and clamp to [0, 1]
  }

  private updateLocalAudioLevel(): void {
    if (!this.audioAnalyser) return;

    const bufferLength = this.audioAnalyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    this.audioAnalyser.getByteFrequencyData(dataArray);

    // Calculate average audio level
    const audioLevel = this.calculateAudioLevel(dataArray);

    // Update local peer audio level for UI updates
    if (this.roomState.localPeer) {
      this.roomState.localPeer.audioLevel = audioLevel;
      this.roomState.localPeer.isSpeaking = audioLevel > ACTIVE_SPEAKER.AUDIO_LEVEL_THRESHOLD;
    }

    // Trigger smart reporting with advanced throttling/debouncing
    this.smartReportAudioLevel();
  }

  private handleActiveSpeakerChanged(activeSpeakerId: string | null, _timestamp: number): void {
    // Reset all peers' active speaker status
    for (const peer of this.roomState.peers.values()) {
      peer.isActiveSpeaker = false;
    }
    if (this.roomState.localPeer) {
      this.roomState.localPeer.isActiveSpeaker = false;
    }

    // Set new active speaker
    if (activeSpeakerId) {
      const activePeer = this.roomState.peers.get(activeSpeakerId);
      if (activePeer) {
        activePeer.isActiveSpeaker = true;
      } else if (this.roomState.localPeer && this.roomState.localPeer.id === activeSpeakerId) {
        this.roomState.localPeer.isActiveSpeaker = true;
      }
    }

    // Update UI
    this.updateActiveSpeakerUI(activeSpeakerId);
    this.updateVideoGridActiveSpeaker();
  }

  private updateActiveSpeakerUI(_activeSpeakerId: string | null): void { }

  private updateVideoGridActiveSpeaker(): void {
    // Update video grid to highlight active speaker
    const videoItems = document.querySelectorAll('.video-item');
    videoItems.forEach(item => {
      item.classList.remove('active-speaker', 'speaking');
    });

    // Highlight active speaker
    for (const peer of this.roomState.peers.values()) {
      if (peer.isActiveSpeaker) {
        const videoElement = document.querySelector(`[data-peer-id="${peer.id}"]`);
        if (videoElement) {
          videoElement.classList.add('active-speaker');
        }
      }
      if (peer.isSpeaking) {
        const videoElement = document.querySelector(`[data-peer-id="${peer.id}"]`);
        if (videoElement) {
          videoElement.classList.add('speaking');
        }
      }
    }

    // Check local peer
    if (this.roomState.localPeer?.isActiveSpeaker) {
      this.elements.localVideo.parentElement?.classList.add('active-speaker');
    }
    if (this.roomState.localPeer?.isSpeaking) {
      this.elements.localVideo.parentElement?.classList.add('speaking');
    }
  }

  private stopAudioLevelMonitoring(): void {
    // Use centralized timer cleanup
    this.clearAllTimers();

    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
    this.audioAnalyser = null;

    // Reset tracking variables
    this.activeSpeakerState = {
      lastReportedLevel: 0,
      lastReportTime: 0,
      isCurrentlySpeaking: false,
      silenceStartTime: 0,
      speakingStartTime: 0,
      participantCount: 0,
      lastThrottleTime: 0
    };
  }

  // Enhanced producer creation with simulcast support
  private async startProducingWithSimulcast(): Promise<void> {
    if (!this.transports.producerTransport || !this.streams.localVideoTrack || !this.streams.localAudioTrack) {
      throw new Error('Transport or tracks not available');
    }

    try {
      // Produce video with simulcast
      const videoProducer = await this.transports.producerTransport.produce({
        track: this.streams.localVideoTrack,
        encodings: SIMULCAST_ENCODINGS,
        appData: { source: 'camera' }
      }) as any;

      this.roomState.localPeer!.producers.set(videoProducer.id, videoProducer);

      // Produce audio (no simulcast needed for audio)
      const audioProducer = await this.transports.producerTransport.produce({
        track: this.streams.localAudioTrack,
        appData: { source: 'microphone' }
      }) as any;

      this.roomState.localPeer!.producers.set(audioProducer.id, audioProducer);

      // Initialize active speaker detection after audio producer is ready
      await this.initializeActiveSpeakerDetection();

    } catch (error) {
      throw error;
    }
  }

  private async handleLeaveRoom(): Promise<void> {
    try {
      this.loading.show();
      this.socket.emit('leaveRoom');
      this.cleanup();
      this.showJoinForm();
      this.updateConnectionStatus(false);
      this.loading.hide();
      this.notifications.showSuccess('Left the room');

      // Clear the global client instance to allow re-initialization
      (window as any).mediaSoupClient = null;

    } catch (error) {
      this.loading.hide();
      this.notifications.showError('Failed to leave room');
    }
  }

  private cleanup(): void {
    // Stop active speaker detection
    this.stopAudioLevelMonitoring();

    // Stop screen sharing if active
    if (this.isScreenSharing) {
      this.stopScreenShare().catch(console.error);
    }

    // Stop local media streams
    if (this.streams.localStream) {
      this.streams.localStream.getTracks().forEach(track => track.stop());
      this.streams.localStream = null;
      this.streams.localVideoTrack = null;
      this.streams.localAudioTrack = null;
    }

    // Stop screen streams
    if (this.streams.screenStream) {
      this.streams.screenStream.getTracks().forEach(track => track.stop());
      this.streams.screenStream = null;
      this.streams.screenVideoTrack = null;
      this.streams.screenAudioTrack = null;
    }

    // Close producers
    if (this.roomState.localPeer) {
      this.roomState.localPeer.producers.forEach(producer => producer.close());
      this.roomState.localPeer.screenProducers.forEach(producer => producer.close());
    }

    // Close consumers
    this.roomState.peers.forEach(peer => {
      peer.consumers.forEach(consumer => consumer.close());
    });

    // Close transports
    if (this.transports.producerTransport) {
      this.transports.producerTransport.close();
      this.transports.producerTransport = null;
    }
    if (this.transports.consumerTransport) {
      this.transports.consumerTransport.close();
      this.transports.consumerTransport = null;
    }

    // Disconnect socket
    if (this.socket.connected) {
      this.socket.disconnect();
    }

    // Reset room state
    this.roomState.roomId = '';
    this.roomState.peers.clear();
    this.roomState.localPeer = null;
    this.videoGrid.clear();

    // Reset UI elements
    this.elements.joinBtn.disabled = false;
    this.elements.joinBtn.textContent = 'Join Room';
    this.elements.toggleVideoBtn.classList.add('active');
    this.elements.toggleVideoBtn.classList.remove('inactive');
    this.elements.toggleAudioBtn.classList.add('active');
    this.elements.toggleAudioBtn.classList.remove('inactive');
  }

  private showConferenceUI(roomId: string): void {
    this.elements.joinForm.classList.add('hidden');
    this.elements.conferenceUI.classList.remove('hidden');
    this.elements.roomIdDisplay.textContent = roomId;
    this.updateParticipantCount();
  }

  private showJoinForm(): void {
    this.elements.joinForm.classList.remove('hidden');
    this.elements.conferenceUI.classList.add('hidden');
  }

  private updateConnectionStatus(connected: boolean): void {
    this.elements.roomStatus.textContent = connected ? 'Connected' : 'Disconnected';
    this.elements.roomStatus.classList.toggle('connected', connected);
  }

  private updateParticipantCount(): void {
    const totalCount = this.roomState.peers.size + (this.roomState.localPeer ? 1 : 0);
    this.elements.participantCount.textContent = formatParticipantCount(totalCount);
    this.videoGrid.updateGridLayout(totalCount);
  }

  private async resumeConsumer(consumerId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.emit('resumeConsumer', { consumerId }, (response: ApiResponse) => {
        if (response.error) reject(new Error(response.error));
        else resolve();
      });
    });
  }

  public async validateMediaSoupFlow(): Promise<any> {
    const validation = {
      transport: { producer: null as any, consumer: null as any },
      consumers: [] as any[],
      videoElements: [] as any[],
      issues: [] as string[],
      summary: {
        sendTransportConnected: false,
        recvTransportConnected: false,
        consumersCount: 0,
        videoElementsCount: 0,
        tracksCount: 0,
        hasIssues: false,
        rootCauseIdentified: false
      }
    };

    // Check producer transport
    if (this.transports.producerTransport) {
      const transport = this.transports.producerTransport as any;
      validation.transport.producer = {
        id: transport.id,
        connectionState: transport.connectionState,
        iceConnectionState: transport.iceConnectionState,
        dtlsState: transport.dtlsState
      };
      validation.summary.sendTransportConnected = transport.connectionState === 'connected';

      if (transport.connectionState !== 'connected' || transport.dtlsState !== 'connected') {
        validation.issues.push('Producer transport not fully connected');
      }
    } else {
      validation.issues.push('Producer transport not created');
    }

    // Check consumer transport
    if (this.transports.consumerTransport) {
      const transport = this.transports.consumerTransport as any;
      validation.transport.consumer = {
        id: transport.id,
        connectionState: transport.connectionState,
        iceConnectionState: transport.iceConnectionState,
        dtlsState: transport.dtlsState
      };
      validation.summary.recvTransportConnected = transport.connectionState === 'connected';

      if (transport.connectionState !== 'connected' || transport.dtlsState !== 'connected') {
        validation.issues.push('Consumer transport not fully connected');
        validation.summary.rootCauseIdentified = true;
      }
    } else {
      validation.issues.push('Consumer transport not created');
    }

    // Check consumers
    this.roomState.peers.forEach((peer, peerId) => {
      peer.consumers.forEach((consumer) => {
        const consumerInfo = {
          id: consumer.id,
          peerId,
          kind: consumer.kind,
          paused: consumer.paused,
          producerId: consumer.producerId,
          trackReadyState: consumer.track.readyState
        };
        validation.consumers.push(consumerInfo);
        validation.summary.consumersCount++;

        if (consumer.paused) validation.issues.push(`Consumer ${consumer.id} is paused`);
        if (consumer.track.readyState !== 'live') validation.issues.push(`Consumer ${consumer.id} track not live: ${consumer.track.readyState}`);
      });
    });

    // Check video elements
    const remoteVideos = document.querySelectorAll('.video-item:not(.local-video) video') as NodeListOf<HTMLVideoElement>;
    validation.summary.videoElementsCount = remoteVideos.length;

    remoteVideos.forEach((videoElement, index) => {
      const stream = videoElement.srcObject as MediaStream;
      const videoInfo = {
        index,
        id: videoElement.closest('.video-item')?.id,
        srcObject: !!stream,
        autoplay: videoElement.autoplay,
        muted: videoElement.muted,
        paused: videoElement.paused,
        readyState: videoElement.readyState,
        tracks: stream ? stream.getTracks().length : 0
      };
      validation.videoElements.push(videoInfo);
      validation.summary.tracksCount += videoInfo.tracks;

      if (!videoElement.autoplay) validation.issues.push(`Video element ${index} missing autoplay attribute`);
      if (!stream) validation.issues.push(`Video element ${index} has no srcObject`);
      if (stream && stream.getTracks().length === 0) validation.issues.push(`Video element ${index} stream has no tracks`);
    });

    validation.summary.hasIssues = validation.issues.length > 0;
    return validation;
  }

  public exposeDebugMethods(): void {
    (window as any).mediasoupDebug = {
      getDebugInfo: () => this.getDebugInfo(),
      checkMediaFlow: () => this.checkMediaFlow(),
      validateFlow: () => this.validateMediaSoupFlow(),
      forceResumeConsumers: () => {
        this.roomState.peers.forEach((peer) => {
          peer.consumers.forEach((_, consumerId) => {
            this.resumeConsumer(consumerId).catch(() => { });
          });
        });
      },
      forcePlayVideos: () => {
        const allVideos = document.querySelectorAll('video') as NodeListOf<HTMLVideoElement>;
        allVideos.forEach((video) => {
          video.play().catch(() => { });
        });
      },
      checkTransports: () => ({
        producer: this.transports.producerTransport ? {
          id: this.transports.producerTransport.id,
          connectionState: (this.transports.producerTransport as any).connectionState,
          iceConnectionState: (this.transports.producerTransport as any).iceConnectionState,
          dtlsState: (this.transports.producerTransport as any).dtlsState
        } : null,
        consumer: this.transports.consumerTransport ? {
          id: this.transports.consumerTransport.id,
          connectionState: (this.transports.consumerTransport as any).connectionState,
          iceConnectionState: (this.transports.consumerTransport as any).iceConnectionState,
          dtlsState: (this.transports.consumerTransport as any).dtlsState
        } : null
      })
    };
  }

  public getDebugInfo() {
    return {
      roomState: {
        roomId: this.roomState.roomId,
        localPeer: this.roomState.localPeer ? {
          id: this.roomState.localPeer.id,
          producersCount: this.roomState.localPeer.producers.size,
          consumersCount: this.roomState.localPeer.consumers.size
        } : null,
        peersCount: this.roomState.peers.size,
        peers: Array.from(this.roomState.peers.entries()).map(([id, peer]) => ({
          id,
          producersCount: peer.producers.size,
          consumersCount: peer.consumers.size
        }))
      },
      transports: {
        producerTransport: this.transports.producerTransport ? {
          id: this.transports.producerTransport.id,
          connectionState: (this.transports.producerTransport as any).connectionState
        } : null,
        consumerTransport: this.transports.consumerTransport ? {
          id: this.transports.consumerTransport.id,
          connectionState: (this.transports.consumerTransport as any).connectionState
        } : null
      },
      streams: {
        hasLocalStream: !!this.streams.localStream,
        localVideoTrack: this.streams.localVideoTrack ? {
          enabled: this.streams.localVideoTrack.enabled,
          readyState: this.streams.localVideoTrack.readyState
        } : null,
        localAudioTrack: this.streams.localAudioTrack ? {
          enabled: this.streams.localAudioTrack.enabled,
          readyState: this.streams.localAudioTrack.readyState
        } : null
      }
    };
  }

  public async checkMediaFlow() {
    const remoteVideos = document.querySelectorAll('.video-item:not(.local-video) video') as NodeListOf<HTMLVideoElement>;
    remoteVideos.forEach((videoElement) => {
      const stream = videoElement.srcObject as MediaStream;
      console.log(`Remote video:`, {
        srcObject: !!stream,
        tracks: stream ? stream.getTracks().length : 0,
        autoplay: videoElement.autoplay,
        muted: videoElement.muted,
        paused: videoElement.paused,
        readyState: videoElement.readyState
      });
    });
    return this.getDebugInfo();
  }
}
