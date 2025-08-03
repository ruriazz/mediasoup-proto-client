// Main application entry point
import './style.css';
import { MediaSoupClient } from './mediasoup-client';
import { CONFIG } from './config';
import type { ConferenceConfig } from './types';

// Configuration
const config: ConferenceConfig = {
  serverUrl: CONFIG.SERVER_URL,
  iceServers: CONFIG.ICE_SERVERS
};

// Global variable to hold the MediaSoup client instance
let mediaSoupClient: MediaSoupClient | null = null;

// Cached DOM elements for performance
const elements = {
  joinBtn: document.getElementById('join-btn') as HTMLButtonElement,
  roomIdInput: document.getElementById('room-id') as HTMLInputElement,
  peerIdInput: document.getElementById('peer-id') as HTMLInputElement
};

// Initialize the application UI
function initializeApp() {
  console.log('MediaSoup Video Conference Client UI initialized');
  
  // Setup event handlers with delegation
  elements.joinBtn?.addEventListener('click', handleJoinRoom);
  
  // Setup Enter key handlers with single event listener
  [elements.roomIdInput, elements.peerIdInput].forEach(input => {
    input?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') handleJoinRoom();
    });
  });
}

// Handle join room action
async function handleJoinRoom() {
  if (!elements.joinBtn) return;
  
  try {
    console.log('Initializing MediaSoup client and connecting...');
    
    // Optimized button state management
    updateButtonState(true, 'Connecting...');
    
    if (!mediaSoupClient) {
      mediaSoupClient = new MediaSoupClient(config);
      (window as any).mediaSoupClient = mediaSoupClient;
    }
    
    await mediaSoupClient.initialize();
    console.log('MediaSoup client initialized and room joined successfully!');
    
  } catch (error) {
    console.error('Failed to initialize and join room:', error);
    handleJoinError(error as Error);
  }
}

// Optimized button state management
function updateButtonState(disabled: boolean, text?: string) {
  if (!elements.joinBtn) return;
  elements.joinBtn.disabled = disabled;
  if (text) elements.joinBtn.textContent = text;
}

// Centralized error handling
function handleJoinError(_error: Error) {
  updateButtonState(false, 'Join Room');
  mediaSoupClient = null;
  (window as any).mediaSoupClient = null;
  showErrorMessage('Failed to join room. Please check the console for more details and ensure the MediaSoup server is running.');
}

// Helper function to reset join button state  
function resetJoinButton() {
  updateButtonState(false, 'Join Room');
}

// Optimized error message display
function showErrorMessage(message: string) {
  const errorDiv = document.createElement('div');
  errorDiv.style.cssText = `
    position: fixed; top: 20px; right: 20px; background: #ef4444; color: white;
    padding: 1rem 1.5rem; border-radius: 8px; z-index: 9999;
    box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1); max-width: 400px;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 0.875rem;
  `;
  
  errorDiv.innerHTML = `
    <div style="display: flex; align-items: center; justify-content: space-between;">
      <span>${message}</span>
      <button onclick="this.parentElement.parentElement.remove()" style="
        margin-left: 1rem; background: none; border: none; color: white;
        cursor: pointer; font-size: 1.2rem; padding: 0; line-height: 1;
      ">&times;</button>
    </div>
  `;
  
  document.body.appendChild(errorDiv);
  
  // Auto remove after 5 seconds
  setTimeout(() => errorDiv.remove(), 5000);
}

// Wait for DOM to be fully loaded
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeApp);
} else {
  initializeApp();
}

// Global error handling
window.addEventListener('error', () => resetJoinButton());
window.addEventListener('unhandledrejection', (event) => {
  resetJoinButton();
  event.preventDefault();
});

// Debug functions
(window as any).debugMediaSoup = {
  getState: () => (window as any).mediaSoupClient?.roomState,
  getTransports: () => (window as any).mediaSoupClient?.transports,
  getStreams: () => (window as any).mediaSoupClient?.streams,
  getPeers: () => (window as any).mediaSoupClient?.roomState?.peers,
  clearConsole: () => console.clear(),
  resetJoinButton: resetJoinButton
};

console.log('MediaSoup Video Conference Client');
console.log('Debug functions available: window.debugMediaSoup');
console.log('Client instance available at: window.mediaSoupClient (after joining room)');
