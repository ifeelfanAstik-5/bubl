import {
  UserProfile,
  BubblePost,
  Friend,
  DirectMessage,
  AvatarConfig,
  WeatherCondition,
  ModerationWarningRecord,
  BubbleType
} from '../../shared/types';

const RAW_API_URL = (import.meta as any).env?.VITE_API_URL || '';
const API_BASE = RAW_API_URL ? `${RAW_API_URL.replace(/\/+$/, '')}/api` : '/api';

class ApiClient {
  private token: string | null = null;

  constructor() {
    if (typeof localStorage !== 'undefined') {
      this.token = localStorage.getItem('bubl_auth_token');
    }
  }

  setToken(token: string) {
    this.token = token;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('bubl_auth_token', token);
    }
  }

  clearToken() {
    this.token = null;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('bubl_auth_token');
      localStorage.removeItem('bubl_user_profile');
    }
  }

  saveCachedUser(user: UserProfile) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('bubl_user_profile', JSON.stringify(user));
    }
  }

  getCachedUser(): UserProfile | null {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('bubl_user_profile');
      if (saved) {
        try {
          return JSON.parse(saved);
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  hasToken(): boolean {
    return Boolean(this.token);
  }

  /** Like request(), but returns the whole JSON body and status so callers can read errors and extra fields. */
  private async call<T = any>(endpoint: string, options: RequestInit = {}): Promise<{ ok: boolean; status: number; body: T | null }> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>)
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    try {
      const res = await fetch(`${API_BASE}${endpoint}`, { ...options, headers, credentials: 'include' });
      if (res.status === 401) this.clearToken();
      const body = await res.json().catch(() => null);
      return { ok: res.ok, status: res.status, body };
    } catch {
      return { ok: false, status: 0, body: null };
    }
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T | null> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>)
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    try {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        headers,
        credentials: 'include' // include session cookies for web
      });

      if (!res.ok) {
        if (res.status === 401) {
          // Token expired or invalid
          this.clearToken();
        }
        return null;
      }

      const json = await res.json();
      return json.data !== undefined ? json.data : json;
    } catch (e) {
      return null;
    }
  }

  // AUTHENTICATION & ONBOARDING
  async login(identifier: string, password: string): Promise<{ success: boolean; data?: { token: string; user: UserProfile }; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
        credentials: 'include'
      });
      const json = await res.json();
      if (json.success && json.data?.token) {
        this.setToken(json.data.token);
        if (json.data.user) {
          this.saveCachedUser(json.data.user);
        }
      }
      return json;
    } catch (e: any) {
      return { success: false, error: e.message || 'Connection error during login' };
    }
  }

  async googleAuth(credential: string): Promise<{ success: boolean; data?: { token: string; user: UserProfile }; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential }),
        credentials: 'include'
      });
      const json = await res.json();
      if (json.success && json.data?.token) {
        this.setToken(json.data.token);
        if (json.data.user) {
          this.saveCachedUser(json.data.user);
        }
      }
      return json;
    } catch (e: any) {
      return { success: false, error: e.message || 'Google authentication error' };
    }
  }

  async registerSimple(payload: {
    nickname: string;
    email: string;
    password: string;
    code: string;
    dob?: string;
  }): Promise<{ success: boolean; data?: { token: string; user: UserProfile }; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/auth/register-simple`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'include'
      });
      const json = await res.json();
      if (json.success && json.data?.token) {
        this.setToken(json.data.token);
        if (json.data.user) {
          this.saveCachedUser(json.data.user);
        }
      }
      return json;
    } catch (e: any) {
      return { success: false, error: e.message || 'Registration error' };
    }
  }

  async requestOtp(email: string, purpose: 'login' | 'signup' = 'signup'): Promise<{ success: boolean; testCode?: string; message: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/auth/otp/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, purpose })
      });
      return await res.json();
    } catch (e: any) {
      return { success: false, message: 'Failed to request code', error: e.message };
    }
  }

  async verifyLoginOtp(email: string, code: string): Promise<{ success: boolean; data?: { token: string; user: UserProfile }; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/auth/otp/verify-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
        credentials: 'include'
      });
      const json = await res.json();
      if (json.success && json.data?.token) {
        this.setToken(json.data.token);
        if (json.data.user) {
          this.saveCachedUser(json.data.user);
        }
      }
      return json;
    } catch (e: any) {
      return { success: false, error: e.message || 'Verification error' };
    }
  }

  /** Saves the profile a new account chooses after signing up (name, city, avatar, hobbies, bubble types). */
  async setupProfile(payload: {
    nickname: string;
    dob: string;
    pronouns: string;
    location: string;
    latitude: number;
    longitude: number;
    bio: string;
    languages: string[];
    exchangeInterest: string;
    hobbies: string[];
    avatar: AvatarConfig;
    unlockedBubbleTypes: string[];
  }): Promise<{ success: boolean; data?: UserProfile; error?: string }> {
    const { body } = await this.call('/me/setup', { method: 'POST', body: JSON.stringify(payload) });
    if (body?.success && body.data) this.saveCachedUser(body.data);
    return body || { success: false, error: 'Could not reach the atmosphere. Please try again.' };
  }


  async logout(): Promise<boolean> {
    await this.request('/auth/logout', { method: 'POST' });
    this.clearToken();
    return true;
  }

  // USER & PROFILE
  async getMe(): Promise<UserProfile | null> {
    return this.request<UserProfile>('/me');
  }

  /**
   * Startup session check. Distinguishes a rejected session (401) from transient failures
   * (network errors, 5xx), so a flaky connection never logs the user out.
   */
  async checkSession(): Promise<{ user: UserProfile | null; unauthorized: boolean }> {
    if (!this.token) return { user: null, unauthorized: true };
    try {
      const res = await fetch(`${API_BASE}/me`, {
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
        credentials: 'include'
      });
      if (res.status === 401) {
        this.clearToken();
        return { user: null, unauthorized: true };
      }
      if (!res.ok) return { user: null, unauthorized: false };
      const json = await res.json();
      return { user: json.data ?? null, unauthorized: false };
    } catch {
      return { user: null, unauthorized: false };
    }
  }

  async updateProfile(
    updated: Partial<UserProfile>
  ): Promise<{ success: boolean; data?: UserProfile; error?: string }> {
    const { body } = await this.call('/me', { method: 'PATCH', body: JSON.stringify(updated) });
    if (body?.success && body.data) this.saveCachedUser(body.data);
    return body || { success: false, error: 'Could not reach the atmosphere. Please try again.' };
  }

  async updateAvatar(avatar: AvatarConfig): Promise<boolean> {
    const res = await this.request('/me/avatar', {
      method: 'PATCH',
      body: JSON.stringify(avatar)
    });
    return res !== null;
  }

  async takeBreathPause(): Promise<{
    success: boolean;
    mixtureVialMl?: number;
    breathExp?: number;
    breathLevel?: number;
    nextBreathPauseAt?: number;
    newBubbleTypes?: BubbleType[];
    error?: string;
  }> {
    const { body } = await this.call('/users/breathe', { method: 'POST' });
    return body || { success: false, error: 'Could not reach the atmosphere. Please try again.' };
  }

  // ATMOSPHERIC WEATHER & WINDS
  async getWeather(lat: number, lon: number): Promise<WeatherCondition | null> {
    return this.request<WeatherCondition>(`/weather/current?lat=${lat}&lon=${lon}`);
  }

  // BUBBLES
  async getAtmosphereBubbles(): Promise<BubblePost[]> {
    const list = await this.request<BubblePost[]>('/bubbles/atmosphere');
    return list || [];
  }

  async burstBubble(bubbleId: string): Promise<{
    success: boolean;
    data?: {
      alreadyBurst: boolean;
      dailyBurstsRemaining: number;
      breathExp: number;
      breathLevel: number;
      sharedHobbies?: string[];
      newBubbleTypes?: BubbleType[];
    };
    reason?: string;
    error?: string;
  }> {
    const { body } = await this.call('/bubbles/burst', { method: 'POST', body: JSON.stringify({ bubbleId }) });
    return body || { success: false, error: 'Could not reach the atmosphere. Please try again.' };
  }

  /** Tells the server the "a new bubl found you" moment was shown for these types. */
  async markBubbleTypesSeen(types: BubbleType[]): Promise<void> {
    if (types.length === 0) return;
    await this.call('/me/bubble-types/seen', { method: 'POST', body: JSON.stringify({ types }) });
  }

  /** POSTs an action and returns the server's verdict, with its message on refusal. */
  private async action(endpoint: string, payload?: unknown, method = 'POST'): Promise<{ success: boolean; error?: string }> {
    const { body } = await this.call(endpoint, {
      method,
      body: payload === undefined ? undefined : JSON.stringify(payload)
    });
    return body || { success: false, error: 'Could not reach the atmosphere. Please try again.' };
  }

  async publishBubble(payload: {
    title: string;
    content: string;
    bubbleType: string;
    bubbleColor: string;
    breathEffort: string;
    hobbies: string[];
    mixtureEssence?: string;
    promptQuestion?: string;
  }): Promise<{
    success: boolean;
    bubbleId?: string;
    mixtureVialMl?: number;
    breathExp?: number;
    breathLevel?: number;
    newBubbleTypes?: BubbleType[];
    moderation?: { approved: boolean; warning?: ModerationWarningRecord };
    error?: string;
  }> {
    const { body } = await this.call('/bubbles', { method: 'POST', body: JSON.stringify(payload) });
    return body || { success: false, error: 'Could not reach the atmosphere. Please try again.' };
  }

  async getMyBubbles(): Promise<BubblePost[]> {
    const list = await this.request<BubblePost[]>('/bubbles/mine');
    return list || [];
  }

  async deleteBubble(bubbleId: string): Promise<{ success: boolean; error?: string }> {
    return this.action(`/bubbles/${bubbleId}`, undefined, 'DELETE');
  }

  // ORBITS / CONNECTIONS
  /** Pen pals, or null when the server could not be reached (keep what is on screen). */
  async getOrbits(): Promise<Friend[] | null> {
    return this.request<Friend[]>('/orbits');
  }

  async releaseOrbit(friendId: string): Promise<{ success: boolean; error?: string }> {
    return this.action(`/orbits/${friendId}/release`);
  }

  async restoreOrbit(friendId: string): Promise<{ success: boolean; error?: string }> {
    return this.action(`/orbits/${friendId}/restore`);
  }

  async handshakeMedia(friendId: string, action: 'request' | 'approve'): Promise<{ success: boolean; error?: string }> {
    return this.action(`/orbits/${friendId}/handshake`, { action });
  }

  // DISPATCHES / MESSAGES
  /** A thread, or null when the server could not be reached (keep what is on screen). */
  async getMessages(friendId: string): Promise<DirectMessage[] | null> {
    return this.request<DirectMessage[]>(`/orbits/${friendId}/messages`);
  }

  async sendMessage(
    friendId: string,
    payload: {
      title?: string;
      body: string;
      bubbleType?: string;
      breathEffort?: 'gentle' | 'balanced' | 'deep';
      replyToBubbleId?: string;
      mediaAttachments?: any[];
    }
  ): Promise<{
    success: boolean;
    data?: DirectMessage;
    reward?: { rewarded: boolean; mixtureVialMl: number; breathExp: number; breathLevel: number; breathCostMl: number };
    newBubbleTypes?: BubbleType[];
    error?: string;
  }> {
    const { body } = await this.call(`/orbits/${friendId}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    return body || { success: false, error: 'Could not reach the atmosphere. Please try again.' };
  }

  // DEV TOOLS
  async accelerateWinds(): Promise<boolean> {
    const res = await this.request('/dev/accelerate-winds', {
      method: 'POST'
    });
    return res !== null;
  }

  async resetSuspension(): Promise<boolean> {
    const res = await this.request('/dev/reset-suspension', {
      method: 'POST'
    });
    return res !== null;
  }
}

export const apiClient = new ApiClient();
