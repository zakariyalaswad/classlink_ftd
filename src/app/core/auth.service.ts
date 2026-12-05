import { computed, inject, Injectable, InjectionToken, OnDestroy, signal } from '@angular/core';
import { Router } from '@angular/router';
import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  getAuth,
  getIdToken,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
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
  signInWithPopup: (auth: Auth, provider: GoogleAuthProvider) => Promise<UserCredential>;
  signOut: (auth: Auth) => Promise<void>;
  getIdToken: (user: User, forceRefresh?: boolean) => Promise<string>;
  createGoogleProvider: () => GoogleAuthProvider;
}

export const FIREBASE_AUTH_ADAPTER = new InjectionToken<FirebaseAuthAdapter>('FIREBASE_AUTH_ADAPTER', {
  providedIn: 'root',
  factory: () => ({
    getAuth,
    onAuthStateChanged,
    signInWithPopup,
    signOut,
    getIdToken,
    createGoogleProvider: () => new GoogleAuthProvider(),
  }),
});

const FIREBASE_ERRORS: Record<string, string> = {
  'auth/popup-closed-by-user': 'Connexion Google annulée.',
  'auth/popup-blocked': 'La fenêtre Google a été bloquée par le navigateur.',
  'auth/cancelled-popup-request': 'Connexion Google annulée.',
  'auth/unauthorized-domain': "Ce domaine n'est pas autorisé dans Firebase Authentication.",
  'auth/operation-not-allowed': "La connexion Google n'est pas activée dans Firebase Authentication.",
  'auth/network-request-failed': 'Problème de réseau. Vérifiez votre connexion Internet.',
  'auth/too-many-requests': 'Trop de tentatives. Veuillez patienter quelques instants.',
  'auth/user-disabled': 'Ce compte Google a été désactivé.',
  'auth/account-exists-with-different-credential':
    'Un compte existe déjà avec un autre fournisseur de connexion.',
};

function isGoogleUser(u: User | null): u is User {
  if (!u) return false;
  const providers = u.providerData ?? [];
  return providers.some((p) => p?.providerId === 'google.com');
}

/** Firebase Google Authentication + application profile held by the Spring Boot API. */
@Injectable({ providedIn: 'root' })
export class AuthService implements OnDestroy {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly fileStorage = inject(FileStorageService);
  private readonly adapter = inject(FIREBASE_AUTH_ADAPTER);

  readonly firebaseApp: FirebaseApp = getApps().length ? getApp() : initializeApp(environment.firebase);
  private readonly auth: Auth = this.adapter.getAuth(this.firebaseApp);

  readonly user = signal<User | null>(null);
  readonly profile = signal<Utilisateur | null>(null);
  readonly isAuthenticated = computed(() => this.user() !== null);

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
          if (!isGoogleUser(u)) {
            await this.adapter.signOut(this.auth).catch((err) => {
              console.error('[AuthService] Sign-out of non-Google session failed:', err);
            });
            this.clearSessionSignals();
            return;
          }
          this.user.set(u);
          await this.loadProfile(u).catch((err) => {
            console.error('[AuthService] Profile sync failed during session restore:', err);
          });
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
    if (this.unsubscribeAuthState) {
      this.unsubscribeAuthState();
      this.unsubscribeAuthState = null;
    }
  }

  async idToken(forceRefresh = false): Promise<string | null> {
    const current = this.auth.currentUser ?? this.user();
    if (!current) return null;
    return (await this.adapter.getIdToken(current, forceRefresh)) ?? null;
  }

  private clearSessionSignals(): void {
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

  async loginWithGoogle(): Promise<void> {
    try {
      const cred = await this.adapter.signInWithPopup(this.auth, this.adapter.createGoogleProvider());
      if (!isGoogleUser(cred.user)) {
        await this.adapter.signOut(this.auth).catch((err) => {
          console.error('[AuthService] Sign-out of non-Google user failed:', err);
        });
        this.clearSessionSignals();
        throw new Error('Seule la connexion avec Google est autorisée.');
      }
      this.user.set(cred.user);
      await this.loadProfile(cred.user);
    } catch (e) {
      throw this.friendly(e);
    }
    await this.router.navigateByUrl('/home');
  }

  async logout(redirectTo = '/'): Promise<void> {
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

  private friendly(e: unknown): Error {
    const code = (e as { code?: string }).code;
    return new Error((code && FIREBASE_ERRORS[code]) || (e as Error).message || 'Erreur inconnue');
  }
}
