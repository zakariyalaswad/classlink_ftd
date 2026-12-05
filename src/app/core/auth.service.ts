import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { environment } from '../../environments/environment';
import { ApiService } from './api.service';
import { FileStorageService } from './file-storage.service';
import { Utilisateur } from './models';

const FIREBASE_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'Email ou mot de passe incorrect.',
  'auth/invalid-email': 'Adresse email invalide.',
  'auth/email-already-in-use': 'Un compte existe déjà avec cet email.',
  'auth/weak-password': 'Mot de passe trop faible (6 caractères minimum).',
  'auth/operation-not-allowed': "La connexion par email n'est pas activée dans Firebase Authentication.",
  'auth/too-many-requests': 'Trop de tentatives, réessayez plus tard.',
  'auth/popup-closed-by-user': 'Connexion Google annulée.',
  'auth/popup-blocked': 'La fenêtre Google a été bloquée par le navigateur.',
  'auth/cancelled-popup-request': 'Connexion Google annulée.',
  'auth/unauthorized-domain': "Ce domaine n'est pas autorisé dans Firebase Authentication.",
  'auth/unauthorized-continue-uri': 'Domaine de redirection non autorisé dans Firebase.',
  'auth/network-request-failed': 'Problème de réseau.',
  'auth/missing-password': 'Le mot de passe est requis.',
  'auth/missing-email': "L'adresse email est requise.",
  'auth/user-disabled': 'Ce compte a été désactivé.',
  'auth/user-not-found': 'Aucun compte ne correspond à cet email.',
  'auth/wrong-password': 'Email ou mot de passe incorrect.',
};

/** Thrown when a user tries to log in before clicking the activation link received by email. */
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
export class AuthService {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly fileStorage = inject(FileStorageService);
  readonly firebaseApp: FirebaseApp = getApps().length ? getApp() : initializeApp(environment.firebase);
  private readonly auth = getAuth(this.firebaseApp);

  readonly user = signal<User | null>(null);
  readonly profile = signal<Utilisateur | null>(null);

  /** Resolves once the initial Firebase session has been restored. */
  readonly ready: Promise<void>;

  constructor() {
    this.auth.languageCode = 'fr';
    let first = true;
    this.ready = new Promise((resolve) => {
      onAuthStateChanged(this.auth, async (u) => {
        // An account whose email is not verified yet is treated as signed out: it cannot access ClassLink.
        const allowed = u && u.emailVerified ? u : null;
        this.user.set(allowed);
        if (allowed) {
          await this.loadProfile(allowed).catch(() => undefined);
        } else {
          this.profile.set(null);
        }
        if (first) {
          first = false;
          resolve();
        }
      });
    });
  }

  async idToken(): Promise<string | null> {
    return (await this.auth.currentUser?.getIdToken()) ?? null;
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
    let cred;
    try {
      cred = await signInWithEmailAndPassword(this.auth, email, password);
    } catch (e) {
      throw this.friendly(e);
    }
    if (!cred.user.emailVerified) {
      await signOut(this.auth);
      throw new EmailNotVerifiedError(email);
    }
    await this.settled();
    await this.router.navigateByUrl('/home');
  }

  async loginWithGoogle(): Promise<void> {
    try {
      const cred = await signInWithPopup(this.auth, new GoogleAuthProvider());
      if (!cred.user.emailVerified) {
        await signOut(this.auth);
        throw new EmailNotVerifiedError(cred.user.email ?? '');
      }
      this.user.set(cred.user);
      await this.loadProfile(cred.user);
    } catch (e) {
      if (e instanceof EmailNotVerifiedError) throw e;
      throw this.friendly(e);
    }
    await this.router.navigateByUrl('/home');
  }

  /**
   * Creates the Firebase account + application profile, sends the activation email and signs out:
   * the user must click the link received by email before being able to log in.
   */
  async signup(prenom: string, nom: string, email: string, password: string): Promise<void> {
    try {
      const cred = await createUserWithEmailAndPassword(this.auth, email, password);
      await updateProfile(cred.user, { displayName: `${prenom} ${nom}` });
      // Send the activation email first so a transient API error cannot prevent verification delivery
      // (first verified login will still register the profile via loadProfile).
      await this.sendVerificationEmailSafe(cred.user);
      await this.api.register(nom, prenom).catch(() => undefined);
    } catch (e) {
      throw this.friendly(e);
    } finally {
      if (this.auth.currentUser && !this.auth.currentUser.emailVerified) {
        await signOut(this.auth).catch(() => undefined);
      }
    }
  }

  /** Re-sends the activation email (requires the credentials, since the account is not signed in). */
  async resendVerification(email: string, password: string): Promise<void> {
    try {
      const cred = await signInWithEmailAndPassword(this.auth, email, password);
      if (cred.user.emailVerified) {
        await signOut(this.auth);
        return;
      }
      await this.sendVerificationEmailSafe(cred.user);
    } catch (e) {
      throw this.friendly(e);
    } finally {
      if (this.auth.currentUser && !this.auth.currentUser.emailVerified) {
        await signOut(this.auth).catch(() => undefined);
      }
    }
  }

  async resetPassword(email: string): Promise<void> {
    try {
      await sendPasswordResetEmail(this.auth, email, this.verificationSettings());
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
        try {
          await sendPasswordResetEmail(this.auth, email);
        } catch (fallbackErr) {
          throw this.friendly(fallbackErr);
        }
      } else {
        throw this.friendly(e);
      }
    }
    await this.api.forgotPassword(email).catch(() => undefined);
  }

  private async sendVerificationEmailSafe(user: User): Promise<void> {
    try {
      await sendEmailVerification(user, this.verificationSettings());
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
        await sendEmailVerification(user);
        return;
      }
      throw e;
    }
  }

  private verificationSettings() {
    return { url: `${window.location.origin}/login`, handleCodeInApp: false };
  }

  async logout(): Promise<void> {
    await signOut(this.auth);
    this.user.set(null);
    this.profile.set(null);
    await this.router.navigateByUrl('/');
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
