import {
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  getRedirectResult,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { apiClient, setTokens, setUserData, clearAuth, getRefreshToken, getAccessToken, initAuthSession } from '../lib/api';
import { createGoogleAuthProvider, getFirebaseAuth, isFirebaseConfigured, mapFirebaseAuthError } from '../lib/firebase';
import { isLiveRenderPlatform } from './backend-warmer.service';

// ============================================================================
// QURESIGHT — AUTHENTICATION & SESSION SERVICE
// ============================================================================

export interface UserProfile {
  id: number;
  username: string;
  email: string;
  fullName?: string | null;
  role: string;
  roleName?: string;
  organizationId?: string | null;
  patientId?: string | null;
  permissions?: string[];
  authProvider: 'LOCAL' | 'GOOGLE' | 'FIREBASE';
  emailVerified: boolean;
  approvalStatus?: string;
  requestedRole?: string | null;
  profileImageUrl: string | null;
  phone?: string | null;
  preferredLanguage?: string | null;
  createdAt: string | null;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType?: string;
  expiresIn?: number;
  user: UserProfile;
  isNewUser?: boolean;
  pendingApproval?: boolean;
  message?: string | null;
}

export interface MessageResponse {
  message: string;
  success?: boolean;
  cooldownSeconds?: number;
}

export interface ApiErrorResponse {
  timestamp: string;
  status: number;
  message: string;
  errors?: Record<string, string>;
}

function extractErrorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const err = error as {
      code?: string;
      message?: string;
      request?: unknown;
      response?: {
        data?: {
          detail?: string | Array<{ msg?: string; loc?: string[] }>;
          message?: string;
          error?: string;
        };
        status?: number;
      };
    };

    const isLiveRender = isLiveRenderPlatform();

    // Cloud cold-start timeout or Gateway timeout ONLY on live Render platform
    if (
      isLiveRender &&
      (err.code === 'ECONNABORTED' ||
       err.code === 'ETIMEDOUT' ||
       err.message?.includes('timeout') ||
       err.response?.status === 504 ||
       err.response?.status === 502 ||
       err.response?.status === 503)
    ) {
      return 'The cloud server is waking up from standby. Please wait a moment and try again.';
    }

    // Standard connection failure
    if (
      err.message?.includes('Network Error') ||
      err.message?.includes('ECONNREFUSED') ||
      (!err.response && err.request)
    ) {
      return 'Unable to connect to the backend server. Please verify the server is running and try again.';
    }

    const data = err.response?.data;
    if (data) {
      if (typeof data.detail === 'string' && data.detail.trim()) {
        return data.detail;
      }
      if (Array.isArray(data.detail) && data.detail.length > 0) {
        return data.detail[0]?.msg || 'Validation failed. Please check your inputs.';
      }
      if (typeof data.message === 'string' && data.message.trim()) {
        return data.message;
      }
      if (typeof data.error === 'string' && data.error.trim()) {
        return data.error;
      }
    }

    if (!err.response || err.response.status === 0) {
      return isLiveRender
        ? 'The cloud server is waking up from standby. Please wait a moment and try again.'
        : 'Unable to connect to the backend server. Please try again.';
    }
    if (err.response?.status === 401) {
      return 'Invalid credentials or session expired. Please sign in again.';
    }
    if (err.response?.status === 403) {
      return 'Access denied. Please check your account status.';
    }
    if (err.response?.status === 429) {
      return 'Rate limit exceeded. Please wait a moment before trying again.';
    }
    if (err.response?.status && err.response.status >= 500) {
      return 'The backend server is initializing or encountered a temporary issue. Please wait 1–2 minutes and retry.';
    }
    if (err.message) {
      if (err.message.includes('status code 400') || err.message.includes('status code 422')) {
        return 'Please check your information and try again.';
      }
      return err.message;
    }
  }
  return 'An unexpected error occurred. Please try again.';
}

export class AuthService {
  /**
   * Register a new user with email and password and authenticate immediately without OTP.
   */
  static async register(
    payload: {
      username: string;
      email: string;
      password: string;
      fullName?: string;
      requestedRole?: 'PATIENT' | 'CLINICIAN' | 'LAB_TECH';
      professionalLicense?: string;
      department?: string;
      registrationNotes?: string;
    },
    retries = 2
  ): Promise<AuthResponse> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await apiClient.post<AuthResponse>('/auth/register', payload, { timeout: 75000 });
        if (response.data.accessToken && !response.data.pendingApproval) {
          setTokens(response.data.accessToken, response.data.refreshToken);
          setUserData(response.data.user as unknown as Record<string, unknown>);
        }
        return response.data;
      } catch (error) {
        lastError = error;
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status && status >= 400 && status < 500) {
          // Immediately propagate client validation errors without retrying
          throw new Error(extractErrorMessage(error));
        }
        if (attempt < retries) {
          // Cloud server waking up from standby, wait and retry
          await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
          continue;
        }
      }
    }
    throw new Error(extractErrorMessage(lastError));
  }

  /**
   * Resend 6-digit OTP to user's email with cooldown tracking.
   */
  static async resendOtp(email: string): Promise<MessageResponse> {
    try {
      const response = await apiClient.post<MessageResponse>('/auth/resend-otp', { email });
      return response.data;
    } catch (error) {
      throw new Error(extractErrorMessage(error));
    }
  }

  /**
   * Verify email with OTP.
   */
  static async verifyEmail(email: string, otp: string): Promise<AuthResponse> {
    try {
      const response = await apiClient.post<AuthResponse>('/auth/verify-email', { email, otp });
      const data = response.data;

      setTokens(data.accessToken, data.refreshToken);
      setUserData(data.user as unknown as Record<string, unknown>);

      return data;
    } catch (error) {
      throw new Error(extractErrorMessage(error));
    }
  }

  /**
   * Authenticate with email and password (establishes 7-day sliding session).
   */
  static async login(
    credentials: {
      email: string;
      password: string;
      expectedRole?: 'CLINICIAN' | 'LAB_TECH' | 'PATIENT' | 'ADMIN';
    },
    retries = 2
  ): Promise<AuthResponse> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await apiClient.post<AuthResponse>('/auth/login', credentials, { timeout: 75000 });
        const data = response.data;

        setTokens(data.accessToken, data.refreshToken);
        setUserData(data.user as unknown as Record<string, unknown>);

        return data;
      } catch (error) {
        lastError = error;
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status && status >= 400 && status < 500) {
          // Immediately propagate client auth errors without retrying
          throw new Error(extractErrorMessage(error));
        }
        if (attempt < retries) {
          // Cloud server waking up from standby, wait and retry
          await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
          continue;
        }
      }
    }
    throw new Error(extractErrorMessage(lastError));
  }

  /**
   * Exchange a Firebase ID token for a FastAPI 7-day sliding session.
   */
  static async exchangeFirebaseToken(
    idToken: string,
    fullName?: string,
    retries = 2,
    expectedRole?: 'CLINICIAN' | 'LAB_TECH' | 'PATIENT' | 'ADMIN',
    staffOptions?: {
      requestedRole?: 'PATIENT' | 'CLINICIAN' | 'LAB_TECH';
      professionalLicense?: string;
      department?: string;
      registrationNotes?: string;
    }
  ): Promise<AuthResponse> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await apiClient.post<AuthResponse>(
          '/auth/firebase',
          {
            idToken,
            ...(fullName ? { fullName } : {}),
            ...(expectedRole ? { expectedRole } : {}),
            ...(staffOptions?.requestedRole ? { requestedRole: staffOptions.requestedRole } : {}),
            ...(staffOptions?.professionalLicense ? { professionalLicense: staffOptions.professionalLicense } : {}),
            ...(staffOptions?.department ? { department: staffOptions.department } : {}),
            ...(staffOptions?.registrationNotes ? { registrationNotes: staffOptions.registrationNotes } : {}),
          },
          { timeout: 75000 }
        );
        const data = response.data;

        if (data.accessToken && !data.pendingApproval) {
          setTokens(data.accessToken, data.refreshToken);
          setUserData(data.user as unknown as Record<string, unknown>);
        }

        return data;
      } catch (error) {
        lastError = error;
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status && status >= 400 && status < 500) {
          throw new Error(extractErrorMessage(error));
        }
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
          continue;
        }
      }
    }
    throw new Error(extractErrorMessage(lastError));
  }

  /**
   * Sign in with Google via Firebase Authentication (popup with redirect fallback).
   */
  static async firebaseGoogleLogin(
    expectedRole?: 'CLINICIAN' | 'LAB_TECH' | 'PATIENT' | 'ADMIN',
    staffOptions?: {
      requestedRole?: 'PATIENT' | 'CLINICIAN' | 'LAB_TECH';
      professionalLicense?: string;
      department?: string;
      registrationNotes?: string;
    }
  ): Promise<{
    authResponse: AuthResponse | null;
    firebaseUser: { email: string; displayName: string; photoURL: string | null };
    redirecting?: boolean;
  }> {
    const auth = getFirebaseAuth();
    const provider = createGoogleAuthProvider();
    try {
      const cred = await signInWithPopup(auth, provider);
      const idToken = await cred.user.getIdToken();
      const firebaseUser = {
        email: cred.user.email || 'doctor@quresight.ai',
        displayName: (cred.user.displayName || cred.user.email?.split('@')[0] || 'Doctor').replace(/_/g, ' ').trim(),
        photoURL: cred.user.photoURL || null,
      };
      const resolvedStaffOptions =
        staffOptions ??
        (expectedRole === 'CLINICIAN' || expectedRole === 'LAB_TECH'
          ? { requestedRole: expectedRole }
          : undefined);
      const authResponse = await AuthService.exchangeFirebaseToken(
        idToken,
        firebaseUser.displayName,
        2,
        expectedRole,
        resolvedStaffOptions
      );
      if (authResponse.pendingApproval) {
        await signOut(auth).catch(() => {});
      }
      return { authResponse, firebaseUser };
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, provider);
        return {
          authResponse: null,
          firebaseUser: { email: '', displayName: 'Doctor', photoURL: null },
          redirecting: true,
        };
      }
      if (error instanceof Error && !code) {
        throw error;
      }
      throw new Error(mapFirebaseAuthError(error));
    }
  }

  /**
   * Complete a pending Firebase redirect sign-in (if any) and exchange for a FastAPI session.
   */
  static async checkFirebaseRedirectResult(): Promise<{
    authResponse: AuthResponse;
    firebaseUser: { email: string; displayName: string; photoURL: string | null };
  } | null> {
    if (!isFirebaseConfigured()) return null;
    try {
      const auth = getFirebaseAuth();
      const cred = await getRedirectResult(auth);
      if (!cred) return null;
      const idToken = await cred.user.getIdToken();
      const firebaseUser = {
        email: cred.user.email || 'doctor@quresight.ai',
        displayName: (cred.user.displayName || cred.user.email?.split('@')[0] || 'Doctor').replace(/_/g, ' ').trim(),
        photoURL: cred.user.photoURL || null,
      };
      const authResponse = await AuthService.exchangeFirebaseToken(idToken, firebaseUser.displayName);
      return { authResponse, firebaseUser };
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code) {
        throw new Error(mapFirebaseAuthError(error));
      }
      throw error;
    }
  }

  /**
   * Register a new user with Firebase Email/Password and exchange for a FastAPI session.
   */
  static async firebaseRegister(payload: {
    fullName: string;
    email: string;
    password: string;
    requestedRole?: 'PATIENT' | 'CLINICIAN' | 'LAB_TECH';
    professionalLicense?: string;
    department?: string;
    registrationNotes?: string;
  }): Promise<AuthResponse> {
    const auth = getFirebaseAuth();
    let idToken: string;
    try {
      const cred = await createUserWithEmailAndPassword(auth, payload.email.trim(), payload.password);
      if (payload.fullName.trim()) {
        await updateProfile(cred.user, { displayName: payload.fullName.trim() }).catch(() => {});
      }
      idToken = await cred.user.getIdToken(true);
    } catch (error) {
      throw new Error(mapFirebaseAuthError(error));
    }
    const res = await AuthService.exchangeFirebaseToken(idToken, payload.fullName.trim(), 2, undefined, {
      requestedRole: payload.requestedRole,
      professionalLicense: payload.professionalLicense,
      department: payload.department,
      registrationNotes: payload.registrationNotes,
    });
    if (res.pendingApproval) {
      await signOut(auth).catch(() => {});
    }
    return res;
  }

  /**
   * Sign in with Firebase Email/Password and exchange for a FastAPI session.
   */
  static async firebaseLogin(credentials: {
    email: string;
    password: string;
    expectedRole?: 'CLINICIAN' | 'LAB_TECH' | 'PATIENT' | 'ADMIN';
  }): Promise<AuthResponse> {
    const auth = getFirebaseAuth();
    let idToken: string;
    let displayName: string | undefined;
    try {
      const cred = await signInWithEmailAndPassword(auth, credentials.email.trim(), credentials.password);
      displayName = cred.user.displayName || undefined;
      idToken = await cred.user.getIdToken();
    } catch (error) {
      throw new Error(mapFirebaseAuthError(error));
    }
    return AuthService.exchangeFirebaseToken(idToken, displayName, 2, credentials.expectedRole);
  }

  /**
   * Send a Firebase password reset email.
   */
  static async firebaseForgotPassword(email: string): Promise<MessageResponse> {
    try {
      const auth = getFirebaseAuth();
      await sendPasswordResetEmail(auth, email.trim());
      return {
        message: 'Recovery instructions have been dispatched to your email.',
        success: true,
      };
    } catch (error) {
      throw new Error(mapFirebaseAuthError(error));
    }
  }

  /**
   * Complete a Firebase password reset using the oobCode from the email link.
   */
  static async firebaseConfirmPasswordReset(oobCode: string, newPassword: string): Promise<MessageResponse> {
    try {
      const auth = getFirebaseAuth();
      await confirmPasswordReset(auth, oobCode, newPassword);
      return {
        message: 'Password has been reset successfully.',
        success: true,
      };
    } catch (error) {
      throw new Error(mapFirebaseAuthError(error));
    }
  }

  /**
   * Authenticate with Google OAuth credential.
   */
  static async googleLogin(credential: string, retries = 2): Promise<AuthResponse> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await apiClient.post<AuthResponse>(
          '/auth/google',
          { credential },
          { timeout: 75000 }
        );
        const data = response.data;

        setTokens(data.accessToken, data.refreshToken);
        setUserData(data.user as unknown as Record<string, unknown>);

        return data;
      } catch (error) {
        lastError = error;
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status && status >= 400 && status < 500) {
          // Immediately propagate client errors (400, 401, 403, 422) without retrying
          throw new Error(extractErrorMessage(error));
        }
        if (attempt < retries) {
          // Cloud server waking up from standby, wait and retry
          await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
          continue;
        }
      }
    }
    throw new Error(extractErrorMessage(lastError));
  }

  /**
   * Manually trigger session refresh to slide the 7-day inactivity window.
   */
  static async refreshSession(): Promise<AuthResponse> {
    try {
      const refreshToken = getRefreshToken();
      const response = await apiClient.post<AuthResponse>('/auth/refresh', {
        refreshToken: refreshToken || undefined,
      });
      const data = response.data;
      setTokens(data.accessToken, data.refreshToken);
      setUserData(data.user as unknown as Record<string, unknown>);
      return data;
    } catch (error) {
      clearAuth();
      throw new Error(extractErrorMessage(error));
    }
  }

  /**
   * Send a password reset email.
   */
  static async forgotPassword(email: string): Promise<MessageResponse> {
    try {
      const response = await apiClient.post<MessageResponse>('/auth/forgot-password', { email });
      return response.data;
    } catch (error) {
      throw new Error(extractErrorMessage(error));
    }
  }

  /**
   * Reset password using token from reset email.
   */
  static async resetPassword(token: string, newPassword: string): Promise<MessageResponse> {
    try {
      const response = await apiClient.post<MessageResponse>('/auth/reset-password', {
        token,
        newPassword,
      });
      return response.data;
    } catch (error) {
      throw new Error(extractErrorMessage(error));
    }
  }

  /**
   * Get the currently authenticated user's profile and touch active session.
   */
  static async getCurrentUser(): Promise<UserProfile> {
    try {
      const response = await apiClient.get<UserProfile>('/auth/me');
      setUserData(response.data as unknown as Record<string, unknown>);
      return response.data;
    } catch (error) {
      throw new Error(extractErrorMessage(error));
    }
  }

  /**
   * Update the user profile on the backend and sync local storage.
   */
  static async updateProfile(payload: {
    fullName?: string;
    profileImageUrl?: string | null;
    phone?: string | null;
    preferredLanguage?: string | null;
  }): Promise<UserProfile> {
    try {
      const response = await apiClient.patch<UserProfile>('/users/me', payload);
      setUserData(response.data as unknown as Record<string, unknown>);
      return response.data;
    } catch (error) {
      throw new Error(extractErrorMessage(error));
    }
  }

  /**
   * Logout: immediately revokes session in DB and wipes all client state and cookies.
   */
  static async logout(): Promise<void> {
    try {
      const refreshToken = getRefreshToken();
      await apiClient.post('/auth/logout', { refreshToken: refreshToken || undefined }).catch(() => {});
      if (isFirebaseConfigured()) {
        await signOut(getFirebaseAuth()).catch(() => {});
      }
    } finally {
      clearAuth();
    }
  }

  /**
   * Permanently delete user account and associated clinical data.
   */
  static async deleteAccount(): Promise<void> {
    try {
      await apiClient.delete('/auth/account');
    } finally {
      clearAuth();
      if (typeof window !== 'undefined') {
        localStorage.removeItem('quresight_prediction_history');
        localStorage.removeItem('quresight_notifications');
        localStorage.removeItem('quresight_is_new_registration');
      }
    }
  }

  /**
   * Check if user has an active session token.
   */
  static isAuthenticated(): boolean {
    return !!getAccessToken() || !!getRefreshToken();
  }

  /**
   * Initialize session silently on page load.
   */
  static async bootstrapSession(): Promise<UserProfile | null> {
    const user = await initAuthSession();
    return user ? (user as unknown as UserProfile) : null;
  }

  /**
   * Get cached user data from localStorage.
   */
  static getCachedUser(): UserProfile | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('quresight_user_data');
      return raw ? (JSON.parse(raw) as UserProfile) : null;
    } catch {
      return null;
    }
  }
}

