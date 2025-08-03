// Configuration file for MediaSoup client
export const CONFIG = {
  // MediaSoup server configuration
  SERVER_URL: import.meta.env.VITE_MEDIASOUP_SERVER_URL || 'http://localhost:3000',
  
  // ICE servers for WebRTC
  ICE_SERVERS: JSON.parse(import.meta.env.VITE_ICE_SERVERS),
  
  // Media constraints
  MEDIA_CONSTRAINTS: {
    video: {
      width: { ideal: 1280, max: 1920 },
      height: { ideal: 720, max: 1080 },
      frameRate: { ideal: 30, max: 60 }
    },
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: 48000
    }
  },

  // Screen sharing constraints
  SCREEN_CONSTRAINTS: {
    video: {
      width: { ideal: 1920, max: 3840 },
      height: { ideal: 1080, max: 2160 },
      frameRate: { ideal: 15, max: 30 },
      cursor: 'always'
    },
    audio: true
  },

  // Simulcast encodings for video
  SIMULCAST_ENCODINGS: [
    { rid: 'r0', maxBitrate: 100000, scaleResolutionDownBy: 4 },
    { rid: 'r1', maxBitrate: 300000, scaleResolutionDownBy: 2 },
    { rid: 'r2', maxBitrate: 900000, scaleResolutionDownBy: 1 }
  ],

  // Active speaker detection - OPTIMIZED SETTINGS
  ACTIVE_SPEAKER: {
    // Local analysis (for smooth UI)
    ANALYSIS_INTERVAL: 100, // Analyze audio every 100ms locally
    
    // Smart reporting thresholds
    AUDIO_LEVEL_THRESHOLD: 0.015, // Minimum level to be considered speaking
    SIGNIFICANT_CHANGE_THRESHOLD: 0.03, // Report only if change > 3%
    
    // Debouncing settings
    DEBOUNCE_DELAY: 300, // Wait 300ms before confirming state change
    MIN_SPEAKING_DURATION: 200, // Must speak for at least 200ms
    MIN_SILENCE_DURATION: 500, // Must be silent for at least 500ms
    
    // Throttling settings
    MAX_REPORT_FREQUENCY: 2000, // Maximum 1 report per 2 seconds
    HEARTBEAT_INTERVAL: 10000, // Send heartbeat every 10 seconds
    
    // Smart batching
    BATCH_REPORTS: true, // Batch multiple state changes
    BATCH_DELAY: 150, // Wait 150ms to batch reports
    
    // Adaptive scaling
    MAX_PARTICIPANTS_REAL_TIME: 6, // Real-time for small groups
    LARGE_ROOM_MULTIPLIER: 2, // 2x slower for large rooms
  },
  
  // UI configuration
  UI: {
    AUTO_HIDE_CONTROLS_DELAY: 3000, // milliseconds
    TOAST_DURATION: 5000, // milliseconds
    CONNECTION_TIMEOUT: 10000, // milliseconds
  },
  
  // Debug mode
  DEBUG: import.meta.env.VITE_DEBUG === 'true' || import.meta.env.DEV,
  
  // Default room settings
  DEFAULT_ROOM_ID: 'room-123',
  
  // Maximum participants per room (for UI optimization)
  MAX_PARTICIPANTS: 12
};

// Export individual configurations for convenience
export const { 
  SERVER_URL, 
  ICE_SERVERS, 
  MEDIA_CONSTRAINTS, 
  SCREEN_CONSTRAINTS, 
  SIMULCAST_ENCODINGS, 
  ACTIVE_SPEAKER, 
  UI, 
  DEBUG 
} = CONFIG;
