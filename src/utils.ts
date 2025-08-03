// Utility functions for UI notifications and helpers

export class NotificationManager {
  private elements: {
    errorToast: HTMLElement;
    successToast: HTMLElement;
    errorMessage: HTMLElement;
    successMessage: HTMLElement;
    closeError: HTMLElement;
    closeSuccess: HTMLElement;
  };

  constructor() {
    this.elements = {
      errorToast: document.getElementById('error-toast')!,
      successToast: document.getElementById('success-toast')!,
      errorMessage: document.getElementById('error-message')!,
      successMessage: document.getElementById('success-message')!,
      closeError: document.getElementById('close-error')!,
      closeSuccess: document.getElementById('close-success')!
    };

    this.setupEventListeners();
  }

  private setupEventListeners() {
    this.elements.closeError.addEventListener('click', () => this.hideError());
    this.elements.closeSuccess.addEventListener('click', () => this.hideSuccess());
  }

  showError(message: string, duration = 5000) {
    this.elements.errorMessage.textContent = message;
    this.elements.errorToast.classList.remove('hidden');
    
    if (duration > 0) {
      setTimeout(() => this.hideError(), duration);
    }
  }

  showSuccess(message: string, duration = 3000) {
    this.elements.successMessage.textContent = message;
    this.elements.successToast.classList.remove('hidden');
    
    if (duration > 0) {
      setTimeout(() => this.hideSuccess(), duration);
    }
  }

  hideError() {
    this.elements.errorToast.classList.add('hidden');
  }

  hideSuccess() {
    this.elements.successToast.classList.add('hidden');
  }
}

export class LoadingManager {
  private loading: HTMLElement;

  constructor() {
    this.loading = document.getElementById('loading')!;
  }

  show() {
    this.loading.classList.remove('hidden');
  }

  hide() {
    this.loading.classList.add('hidden');
  }
}

export class VideoGridManager {
  private videoGrid: HTMLElement;
  private gridClasses = ['grid-1', 'grid-2', 'grid-3', 'grid-4', 'grid-5', 'grid-6', 'grid-many'];

  constructor() {
    this.videoGrid = document.getElementById('video-grid')!;
  }

  updateGridLayout(participantCount: number) {
    // Remove existing grid classes efficiently
    this.videoGrid.classList.remove(...this.gridClasses);

    // Add appropriate grid class based on participant count
    const gridClass = participantCount <= 1 ? 'grid-1'
      : participantCount === 2 ? 'grid-2'
      : participantCount === 3 ? 'grid-3'
      : participantCount === 4 ? 'grid-4'
      : participantCount <= 6 ? 'grid-6'
      : 'grid-many';
    
    this.videoGrid.classList.add(gridClass);
  }

  addVideoElement(peerId: string, peerName: string, stream: MediaStream, isLocal = false, isScreenShare = false): HTMLVideoElement {
    const videoItem = document.createElement('div');
    videoItem.className = `video-item ${isLocal ? 'local-video' : ''} ${isScreenShare ? 'screen-share' : ''}`;
    videoItem.id = `video-container-${peerId}`;

    const video = document.createElement('video');
    Object.assign(video, {
      id: `video-${peerId}`,
      autoplay: true,
      playsInline: true,
      muted: true,
      controls: false,
      srcObject: stream
    });
    
    video.dataset.peerType = isLocal ? 'local' : 'remote';
    video.dataset.peerId = peerId;

    // Simplified event handlers
    video.addEventListener('canplay', () => {
      video.play().catch(() => {});
    });

    // Create overlay with optimized structure
    const overlay = this.createVideoOverlay(peerName, isLocal);
    
    videoItem.appendChild(video);
    videoItem.appendChild(overlay);
    this.videoGrid.appendChild(videoItem);

    return video;
  }

  private createVideoOverlay(peerName: string, isLocal: boolean): HTMLElement {
    const overlay = document.createElement('div');
    overlay.className = 'video-overlay';

    const peerNameSpan = document.createElement('span');
    peerNameSpan.className = 'peer-name';
    peerNameSpan.textContent = isLocal ? 'You' : peerName;

    const controls = this.createVideoControls();
    const indicators = this.createSpeakingIndicators();

    overlay.appendChild(peerNameSpan);
    overlay.appendChild(controls);
    overlay.appendChild(indicators.speaking);
    overlay.appendChild(indicators.activeSpeaker);
    
    return overlay;
  }

  private createVideoControls(): HTMLElement {
    const videoControls = document.createElement('div');
    videoControls.className = 'video-controls';

    ['video-muted', 'audio-muted'].forEach((className, index) => {
      const icon = document.createElement('span');
      icon.className = `${className} hidden`;
      icon.textContent = index === 0 ? '�' : '�🔇';
      videoControls.appendChild(icon);
    });

    return videoControls;
  }

  private createSpeakingIndicators() {
    const speaking = document.createElement('span');
    speaking.className = 'speaking-indicator';
    speaking.textContent = 'Speaking';

    const activeSpeaker = document.createElement('span');
    activeSpeaker.className = 'active-speaker-badge';
    activeSpeaker.textContent = 'Active Speaker';

    return { speaking, activeSpeaker };
  }

  removeVideoElement(peerId: string) {
    document.getElementById(`video-container-${peerId}`)?.remove();
  }

  updateVideoMuteStatus(peerId: string, videoMuted: boolean, audioMuted: boolean) {
    const videoContainer = document.getElementById(`video-container-${peerId}`);
    if (!videoContainer) return;

    const videoMutedIcon = videoContainer.querySelector('.video-muted') as HTMLElement;
    const audioMutedIcon = videoContainer.querySelector('.audio-muted') as HTMLElement;
    
    videoMutedIcon?.classList.toggle('hidden', !videoMuted);
    audioMutedIcon?.classList.toggle('hidden', !audioMuted);
  }

  clear() {
    // Keep only the local video element - more efficient than innerHTML = ''
    const localVideo = this.videoGrid.querySelector('.local-video');
    Array.from(this.videoGrid.children).forEach(child => {
      if (child !== localVideo) {
        child.remove();
      }
    });
  }
}

// Optimized utility functions
export const generateRandomId = (length = 8): string => 
  Array.from({ length }, () => 
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
      .charAt(Math.floor(Math.random() * 62))
  ).join('');

export const formatParticipantCount = (count: number): string => 
  `${count} participant${count === 1 ? '' : 's'}`;

export function debounce<T extends (...args: any[]) => any>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: NodeJS.Timeout;
  return (...args: Parameters<T>) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => func(...args), wait);
  };
}
