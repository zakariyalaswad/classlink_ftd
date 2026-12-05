import { computed, inject, Injectable, InjectionToken, OnDestroy, signal } from '@angular/core';
import { Router } from '@angular/router';
import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  ActionCodeSettings,
  Auth,
  createUserWithEmailAndPassword,
  getAuth,
  getIdToken,
  getIdTokenResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
  UserCredential,
} from 'firebase/auth';
import { environment } from '../../environments/environment';
import { ApiService } from './api.service';
import { FileStorageService } from './file-storage.service';
import { Utilisateur } from './models';

export interface FirebaseAuthAdapter {
  getAuth: (app: FirebaseApp) => Auth;
  onAuthStateChanged: (auth: Auth, nextOrObserver: (user: User | null) => void) => () => void;
  createUserWithEmailAndPassword: (auth: Auth, email: string, password: string) => Promise<UserCredential>;
  signInWithEmailAndPassword: (auth: Auth, email: string, password: string) => Promise<UserCredential>;
  signInWithPopup: (auth: Auth, provider: GoogleAuthProvider) => Promise<UserCredential>;
  signOut: (auth: Auth) => Promise<void>;
  updateProfile: (user: User, profile: { displayName?: string | null; photoURL?: string | null }) => Promise<void>;
  sendEmailVerification: (user: User, actionCodeSettings?: ActionCodeSettings) => Promise<void>;
  sendPasswordResetEmail: (auth: Auth, email: string, actionCodeSettings?: ActionCodeSettings) => Promise<void>;
  reload: (user: User) => Promise<void>;
  getIdToken: (user: User, forceRefresh?: boolean) => Promise<string>;
  getIdTokenResult: (user: User, forceRefresh?: boolean) => Promise<{ claims: Record<string, unknown> }>;
  createGoogleProvider: () => GoogleAuthProvider;
}

export const FIREBASE_AUTH_ADAPTER = new InjectionToken<FirebaseAuthAdapter>('FIREBASE_AUTH_ADAPTER', {
  providedIn: 'root',
  factory: () => ({
    getAuth,
    onAuthStateChanged,
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    signInWithPopup,
    signOut,
    updateProfile,
    sendEmailVerification,
    sendPasswordResetEmail,
    reload,
    getIdToken,
    getIdTokenResult,
    createGoogleProvider: () => new GoogleAuthProvider(),
  }),
});

export type ResendVerificationResult =
  | { status: 'sent'; email: string }
  | { status: 'already-verified'; email: string };

export interface VerificationStatusResult {
  authenticated: boolean;
  verified: boolean;
  email: string;
}

const FIREBASE_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'Email ou mot de passe incorrect.',
  'auth/invalid-email': 'Adresse email invalide.',
  'auth/email-already-in-use': 'Un compte existe déjà avec cet email.',
  'auth/weak-password': 'Mot de passe trop faible (6 caractères minimum).',
  'auth/operation-not-allowed': "La connexion par email n'est pas activée dans Firebase Authentication.",
  'auth/too-many-requests': 'Trop de tentatives. Veuillez patienter quelques instants avant de réessayer.',
  'auth/popup-closed-by-user': 'Connexion Google annulée.',
  'auth/popup-blocked': 'La fenêtre Google a été bloquée par le navigateur.',
  'auth/cancelled-popup-request': 'Connexion Google annulée.',
  'auth/unauthorized-domain': "Ce domaine n'est pas autorisé dans Firebase Authentication.",
  'auth/unauthorized-continue-uri':
    "Le domaine de redirection n'est pas autorisé dans Firebase Authentication (Authorized domains).",
  'auth/invalid-continue-uri': "L'URL de redirection pour la vérification d'email est invalide.",
  'auth/invalid-user-token': 'Votre session a expiré. Veuillez vous reconnecter.',
  'auth/user-token-expired': 'Votre session a expiré. Veuillez vous reconnecter.',
  'auth/expired-action-code': 'Ce lien de vérification a expiré. Veuillez demander un nouvel email.',
  'auth/invalid-action-code': 'Ce lien de vérification est invalide ou a déjà été utilisé.',
  'auth/network-request-failed': 'Problème de réseau. Vérifiez votre connexion Internet.',
  'auth/missing-password': 'Le mot de passe est requis.',
  'auth/missing-email': "L'adresse email est requise.",
  'auth/user-disabled': 'Ce compte a été désactivé.',
  'auth/user-not-found': 'Aucun compte ne correspond à cet email.',
  'auth/wrong-password': 'Email ou mot de passe incorrect.',
};

const INVALID_SESSION_CODES = new Set([
  'auth/invalid-user-token',
  'auth/user-token-expired',
  'auth/user-disabled',
]);

/** Thrown when a user tries to log in before verifying their email address. */
export class EmailNotVerifiedError extends Error {
  constructor(readonly email: string) {
    super(
      `Votre adresse email${email ? ' (' + email + ')' : ''} n'est pas encore vérifiée. ` +
        "Cliquez sur le lien d'activation reçu par email (pensez à vérifier les spams).",
    );
    this.name = 'EmailNotVerifiedError';
  }
}

/** Firebase Authentication (email/password & Google) + application profile held by the API. */
@Injectable({ providedIn: 'root' })
export class AuthService implements OnDestroy {
  static readonly RESEND_COOLDOWN_SECONDS = 60;

  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly fileStorage = inject(FileStorageService);
  private readonly adapter = inject(FIREBASE_AUTH_ADAPTER);

  readonly firebaseApp: FirebaseApp = getApps().length ? getApp() : initializeApp(environment.firebase);
  private readonly auth: Auth = this.adapter.getAuth(this.firebaseApp);

  /** Raw authenticated Firebase user (may be verified OR unverified). */
  readonly firebaseUser = signal<User | null>(null);
  /** Verified Firebase user allowed to access protected ClassLink features and API endpoints. */
  readonly user = signal<User | null>(null);
  readonly profile = signal<Utilisateur | null>(null);

  readonly isAuthenticated = computed(() => this.firebaseUser() !== null);
  // Derive verification from `user`, which changes from null to the refreshed Firebase User.
  // Firebase reload() mutates the same User object, so a signal holding firebaseUser alone
  // may not emit when emailVerified changes in place.
  readonly isEmailVerified = computed(() => this.user()?.emailVerified === true);
  readonly isUnverifiedAuthenticated = computed(() => {
    const u = this.firebaseUser();
    return u !== null && !u.emailVerified;
  });
  readonly pendingVerificationEmail = computed(() => {
    const u = this.firebaseUser();
    return u && !u.emailVerified ? (u.email ?? '') : '';
  });

  readonly resendCooldownSeconds = signal(0);
  private cooldownEndsAt = 0;
  private cooldownInterval: ReturnType<typeof setInterval> | null = null;
  private unsubscribeAuthState: (() => void) | null = null;

  /** Resolves once the initial Firebase session has been restored. */
  readonly ready: Promise<void>;

  constructor() {
    this.auth.languageCode = 'fr';
    let first = true;
    this.ready = new Promise((resolve) => {
      this.unsubscribeAuthState = this.adapter.onAuthStateChanged(this.auth, async (u) => {
        try {
          if (!u) {
            this.clearSessionSignals();
            return;
          }
          let latest: User = u;
          if (!latest.emailVerified) {
            try {
              await this.adapter.reload(latest);
              latest = this.auth.currentUser ?? latest;
            } catch (err) {
              const code = (err as { code?: string }).code;
              if (code && INVALID_SESSION_CODES.has(code)) {
                await this.adapter.signOut(this.auth).catch(() => undefined);
                this.clearSessionSignals();
                return;
              }
            }
          }
          await this.syncAuthenticatedUser(latest);
        } finally {
          if (first) {
            first = false;
            resolve();
          }
        }
      });
    });
  }

  ngOnDestroy(): void {
    this.clearResendCooldown();
    if (this.unsubscribeAuthState) {
      this.unsubscribeAuthState();
      this.unsubscribeAuthState = null;
    }
  }

  async idToken(forceRefresh = false): Promise<string | null> {
    const current = this.auth.currentUser ?? this.firebaseUser();
    if (!current) return null;
    return (await this.adapter.getIdToken(current, forceRefresh)) ?? null;
  }

  private async syncAuthenticatedUser(u: User): Promise<void> {
    this.firebaseUser.set(u);
    if (u.emailVerified) {
      try {
        const tokenResult = await this.adapter.getIdTokenResult(u);
        if (tokenResult?.claims?.['email_verified'] !== true) {
          await this.adapter.getIdToken(u, true);
        }
      } catch {
        await this.adapter.getIdToken(u, true).catch(() => undefined);
      }
      this.clearResendCooldown();
      try {
        await this.loadProfile(u);
        this.user.set(u);
      } catch {
        // Do not unlock the application if the verified user's ClassLink profile could not be loaded/created.
        this.user.set(null);
        this.profile.set(null);
      }
    } else {
      this.user.set(null);
      this.profile.set(null);
    }
  }

  private clearSessionSignals(): void {
    this.firebaseUser.set(null);
    this.user.set(null);
    this.profile.set(null);
  }

  private async loadProfile(u: User): Promise<void> {
    let p: Utilisateur;
    try {
      p = await this.api.me();
    } catch {
      const [prenom, ...rest] = (u.displayName || u.email?.split('@')[0] || 'Utilisateur').split(' ');
      p = await this.api.register(rest.join(' ') || prenom, prenom);
    }
    const cachedPhoto = await this.fileStorage.getFile([`photo_${u.uid}`]);
    if (p.photoUrl) {
      await this.fileStorage.saveFile(`photo_${u.uid}`, p.photoUrl);
      this.profile.set(p);
    } else if (cachedPhoto) {
      this.profile.set({ ...p, photoUrl: cachedPhoto });
    } else {
      this.profile.set(p);
    }
  }

  async login(email: string, password: string): Promise<void> {
    let cred: UserCredential;
    try {
      cred = await this.adapter.signInWithEmailAndPassword(this.auth, email, password);
    } catch (e) {
      throw this.friendly(e);
    }

    let freshUser = cred.user;
    try {
      await this.adapter.reload(freshUser);
      freshUser = this.auth.currentUser ?? freshUser;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code && INVALID_SESSION_CODES.has(code)) {
        await this.adapter.signOut(this.auth).catch(() => undefined);
        this.clearSessionSignals();
        throw this.friendly(e);
      }
    }

    this.firebaseUser.set(freshUser);
    if (!freshUser.emailVerified) {
      this.user.set(null);
      this.profile.set(null);
      throw new EmailNotVerifiedError(freshUser.email ?? email);
    }

    await this.adapter.getIdToken(freshUser, true);
    this.clearResendCooldown();
    await this.loadProfile(freshUser);
    this.user.set(freshUser);
    await this.settled();
    await this.router.navigateByUrl('/home');
  }

  async loginWithGoogle(): Promise<void> {
    try {
      const cred = await this.adapter.signInWithPopup(this.auth, this.adapter.createGoogleProvider());
      let freshUser = cred.user;
      await this.adapter.reload(freshUser).catch(() => undefined);
      freshUser = this.auth.currentUser ?? freshUser;

      this.firebaseUser.set(freshUser);
      if (!freshUser.emailVerified) {
        this.user.set(null);
        this.profile.set(null);
        throw new EmailNotVerifiedError(freshUser.email ?? '');
      }

      await this.adapter.getIdToken(freshUser, true);
      this.clearResendCooldown();
      await this.loadProfile(freshUser);
      this.user.set(freshUser);
    } catch (e) {
      if (e instanceof EmailNotVerifiedError) throw e;
      throw this.friendly(e);
    }
    await this.router.navigateByUrl('/home');
  }

  /**
   * Creates only the Firebase Authentication account and sends its native verification email.
   * The ClassLink database profile and welcome email are created later, after Firebase confirms
   * emailVerified=true and a verified ID token is available.
   */
  async signup(prenom: string, nom: string, email: string, password: string): Promise<void> {
    let cred: UserCredential;
    try {
      cred = await this.adapter.createUserWithEmailAndPassword(this.auth, email, password);
    } catch (e) {
      if ((e as { code?: string }).code === 'auth/email-already-in-use') {
        // The account exists in Firebase Authentication (deleting your app database does NOT delete it).
        // If it was never verified, sign in with the same credentials and send a fresh verification email
        // instead of leaving the user stuck with "account already exists" and no email.
        await this.resumeUnverifiedSignup(email, password);
        return;
      }
      throw this.friendly(e);
    }

    try {
      await this.adapter.updateProfile(cred.user, { displayName: `${prenom} ${nom}` });
      this.firebaseUser.set(cred.user);
      this.user.set(null);
      this.profile.set(null);

      await this.sendVerificationEmail(cred.user);
      this.startResendCooldown();
      // Do not create a ClassLink profile or send the welcome email before Firebase verifies the address.
      // The profile is created by loadProfile() only after a verified ID token is available.
    } catch (e) {
      throw this.friendly(e);
    }
  }

  /** Re-sends the verification email when someone signs up again with an address that is still unverified. */
  private async resumeUnverifiedSignup(email: string, password: string): Promise<void> {
    let existing: UserCredential;
    try {
      existing = await this.adapter.signInWithEmailAndPassword(this.auth, email, password);
    } catch {
      throw new Error(
        'Un compte existe déjà avec cet email. Connectez-vous, ou utilisez « Mot de passe oublié » si vous ne vous en souvenez plus.',
      );
    }
    await this.adapter.reload(existing.user).catch(() => undefined);
    const user = this.auth.currentUser ?? existing.user;
    this.firebaseUser.set(user);
    if (user.emailVerified) {
      this.user.set(null);
      this.profile.set(null);
      throw new Error('Cette adresse email est déjà vérifiée. Connectez-vous directement.');
    }
    this.user.set(null);
    this.profile.set(null);
    try {
      await this.sendVerificationEmail(user);
      this.startResendCooldown();
    } catch (e) {
      throw this.friendly(e);
    }
  }

  /**
   * Reloads the active Firebase user, checks the latest `emailVerified` status,
   * force-refreshes the Firebase ID token when verified, and updates Angular auth state.
   */
  async refreshVerificationStatus(): Promise<VerificationStatusResult> {
    const current = this.auth.currentUser ?? this.firebaseUser();
    if (!current) {
      this.clearSessionSignals();
      return { authenticated: false, verified: false, email: '' };
    }

    let refreshed = current;
    try {
      await this.adapter.reload(current);
      refreshed = this.auth.currentUser ?? current;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code && INVALID_SESSION_CODES.has(code)) {
        await this.adapter.signOut(this.auth).catch(() => undefined);
        this.clearSessionSignals();
      }
      throw this.friendly(e);
    }

    this.firebaseUser.set(refreshed);
    if (refreshed.emailVerified) {
      await this.adapter.getIdToken(refreshed, true);
      this.clearResendCooldown();
      await this.loadProfile(refreshed);
      this.user.set(refreshed);
      return { authenticated: true, verified: true, email: refreshed.email ?? '' };
    }

    this.user.set(null);
    this.profile.set(null);
    return { authenticated: true, verified: false, email: refreshed.email ?? '' };
  }

  /**
   * Re-sends the Firebase verification email for the currently authenticated Firebase user,
   * enforcing a 60-second cooldown and refreshing verification state before sending.
   */
  async resendVerification(): Promise<ResendVerificationResult> {
    const remaining = this.resendCooldownSeconds();
    if (remaining > 0) {
      throw new Error(`Veuillez patienter ${remaining} seconde(s) avant de renvoyer l'email.`);
    }

    const current = this.auth.currentUser ?? this.firebaseUser();
    if (!current) {
      throw new Error(
        'Votre session a expiré ou vous êtes déconnecté(e). Veuillez vous reconnecter pour recevoir un nouvel email de vérification.',
      );
    }

    try {
      await this.adapter.reload(current);
      const refreshed = this.auth.currentUser ?? current;
      this.firebaseUser.set(refreshed);

      if (refreshed.emailVerified) {
        await this.adapter.getIdToken(refreshed, true);
        this.clearResendCooldown();
        await this.loadProfile(refreshed);
        this.user.set(refreshed);
        return { status: 'already-verified', email: refreshed.email ?? '' };
      }

      await this.sendVerificationEmail(refreshed);
      this.startResendCooldown();
      return { status: 'sent', email: refreshed.email ?? '' };
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code && INVALID_SESSION_CODES.has(code)) {
        await this.adapter.signOut(this.auth).catch(() => undefined);
        this.clearSessionSignals();
      } else if (code === 'auth/too-many-requests') {
        this.startResendCooldown();
      }
      throw this.friendly(e);
    }
  }

  async resetPassword(email: string): Promise<void> {
    try {
      await this.adapter.sendPasswordResetEmail(this.auth, email, this.passwordResetSettings());
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
        try {
          await this.adapter.sendPasswordResetEmail(this.auth, email);
        } catch (fallbackErr) {
          throw this.friendly(fallbackErr);
        }
      } else {
        throw this.friendly(e);
      }
    }
    await this.api.forgotPassword(email).catch(() => undefined);
  }

  private async sendVerificationEmail(user: User): Promise<void> {
    try {
      await this.adapter.sendEmailVerification(user, this.verificationSettings());
    } catch (e) {
      const code = (e as { code?: string }).code;
      // If the site's domain is not in Firebase "Authorized domains", the custom continue URL is rejected and
      // NO email is sent. Retry without it so the user still receives Firebase's default verification email.
      if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
        console.warn(
          `[ClassLink] ${window.location.origin} is not an authorized Firebase domain; sending verification email without continue URL.`,
        );
        await this.adapter.sendEmailVerification(user);
        return;
      }
      throw e;
    }
  }

  verificationSettings(): ActionCodeSettings {
    return {
      url: `${window.location.origin}/verify-email?source=firebase`,
      handleCodeInApp: false,
    };
  }

  private passwordResetSettings(): ActionCodeSettings {
    return {
      url: `${window.location.origin}/login`,
      handleCodeInApp: false,
    };
  }

  private startResendCooldown(seconds = AuthService.RESEND_COOLDOWN_SECONDS): void {
    this.clearResendCooldown();
    this.cooldownEndsAt = Date.now() + seconds * 1000;
    this.resendCooldownSeconds.set(seconds);
    this.cooldownInterval = setInterval(() => {
      const left = Math.max(0, Math.ceil((this.cooldownEndsAt - Date.now()) / 1000));
      this.resendCooldownSeconds.set(left);
      if (left <= 0) {
        this.clearResendCooldown();
      }
    }, 1000);
  }

  clearResendCooldown(): void {
    if (this.cooldownInterval !== null) {
      clearInterval(this.cooldownInterval);
      this.cooldownInterval = null;
    }
    this.cooldownEndsAt = 0;
    this.resendCooldownSeconds.set(0);
  }

  async logout(redirectTo = '/'): Promise<void> {
    this.clearResendCooldown();
    await this.adapter.signOut(this.auth);
    this.clearSessionSignals();
    await this.router.navigateByUrl(redirectTo);
  }

  async updateProfile(nom: string, prenom: string, photoUrl?: string | null): Promise<void> {
    const uid = this.user()?.uid;
    if (uid && photoUrl !== undefined) {
      if (photoUrl) {
        await this.fileStorage.saveFile(`photo_${uid}`, photoUrl);
      } else {
        await this.fileStorage.removeFile(`photo_${uid}`);
      }
    }
    const updated = await this.api.updateProfile(nom, prenom, photoUrl ?? '');
    this.profile.set({ ...updated, photoUrl: photoUrl !== undefined ? photoUrl : (updated.photoUrl ?? null) });
  }

  photoUrl(): string | null {
    return this.profile()?.photoUrl || null;
  }

  fullName(): string {
    const p = this.profile();
    return p ? `${p.prenom} ${p.nom}`.trim() : '';
  }

  private async settled(): Promise<void> {
    for (let i = 0; i < 50 && !this.profile(); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  private friendly(e: unknown): Error {
    const code = (e as { code?: string }).code;
    return new Error((code && FIREBASE_ERRORS[code]) || (e as Error).message || 'Erreur inconnue');
  }
}
