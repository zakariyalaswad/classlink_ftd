import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { Auth, GoogleAuthProvider, User, UserCredential } from 'firebase/auth';
import { environment } from '../environments/environment';
import { routes } from './app.routes';
import { ApiService } from './core/api.service';
import {
  AuthService,
  FIREBASE_AUTH_ADAPTER,
  FirebaseAuthAdapter,
} from './core/auth.service';
import { FileStorageService } from './core/file-storage.service';
import { authGuard, guestGuard } from './core/guards';
import { LoginComponent } from './pages/login.component';
import { NotFoundComponent } from './pages/not-found.component';

interface MockFirebaseUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  providerData: Array<{ providerId: string }>;
}

function createGoogleAuthHarness() {
  const fakeAuth = { languageCode: 'fr', currentUser: null as User | null } as unknown as Auth;
  let currentMockUser: MockFirebaseUser | null = null;
  let listener: ((user: User | null) => void) | null = null;

  const setCurrentUser = (u: MockFirebaseUser | null) => {
    currentMockUser = u;
    (fakeAuth as unknown as { currentUser: User | null }).currentUser = u as unknown as User | null;
  };

  const adapter: jasmine.SpyObj<FirebaseAuthAdapter> = jasmine.createSpyObj<FirebaseAuthAdapter>(
    'FirebaseAuthAdapter',
    ['getAuth', 'onAuthStateChanged', 'signInWithPopup', 'signOut', 'getIdToken', 'createGoogleProvider'],
  );

  adapter.getAuth.and.returnValue(fakeAuth);
  adapter.onAuthStateChanged.and.callFake((_auth, cb) => {
    listener = cb;
    queueMicrotask(() => cb(currentMockUser as unknown as User | null));
    return () => {
      listener = null;
    };
  });
  adapter.signInWithPopup.and.callFake(async () => {
    const u: MockFirebaseUser = currentMockUser ?? {
      uid: 'google-uid-1',
      email: 'sara.benali@gmail.com',
      displayName: 'Sara Benali',
      providerData: [{ providerId: 'google.com' }],
    };
    setCurrentUser(u);
    return { user: u as unknown as User } as UserCredential;
  });
  adapter.signOut.and.callFake(async () => {
    setCurrentUser(null);
  });
  adapter.getIdToken.and.resolveTo('google-firebase-id-token');
  adapter.createGoogleProvider.and.returnValue({ providerId: 'google.com' } as GoogleAuthProvider);

  return {
    adapter,
    setCurrentUser,
    emitAuthState: (u: MockFirebaseUser | null) => {
      setCurrentUser(u);
      listener?.(u as unknown as User | null);
    },
  };
}

describe('Google-Only Authentication, Guards, Routes & Security', () => {
  describe('AuthService (Google Sign-In & Logout)', () => {
    let apiSpy: jasmine.SpyObj<ApiService>;
    let fileStorageSpy: jasmine.SpyObj<FileStorageService>;
    let harness: ReturnType<typeof createGoogleAuthHarness>;

    beforeEach(() => {
      apiSpy = jasmine.createSpyObj<ApiService>('ApiService', ['me', 'register', 'updateProfile']);
      apiSpy.me.and.rejectWith(new Error('404'));
      apiSpy.register.and.resolveTo({
        id: 'google-uid-1',
        nom: 'Benali',
        prenom: 'Sara',
        email: 'sara.benali@gmail.com',
      });

      fileStorageSpy = jasmine.createSpyObj<FileStorageService>('FileStorageService', [
        'getFile',
        'saveFile',
        'removeFile',
      ]);
      fileStorageSpy.getFile.and.resolveTo('');
      fileStorageSpy.saveFile.and.resolveTo();

      harness = createGoogleAuthHarness();

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: ApiService, useValue: apiSpy },
          { provide: FileStorageService, useValue: fileStorageSpy },
          { provide: FIREBASE_AUTH_ADAPTER, useValue: harness.adapter },
        ],
      });
    });

    it('authenticates via GoogleAuthProvider popup, creates profile on first login, and navigates to /home', async () => {
      const auth = TestBed.inject(AuthService);
      await auth.ready;
      const router = TestBed.inject(Router);
      const navSpy = spyOn(router, 'navigateByUrl').and.resolveTo(true);

      await auth.loginWithGoogle();

      expect(harness.adapter.createGoogleProvider).toHaveBeenCalledTimes(1);
      expect(harness.adapter.signInWithPopup).toHaveBeenCalledTimes(1);
      expect(auth.isAuthenticated()).toBeTrue();
      expect(auth.user()?.uid).toBe('google-uid-1');
      expect(auth.profile()?.email).toBe('sara.benali@gmail.com');
      expect(apiSpy.register).toHaveBeenCalledWith('Benali', 'Sara');
      expect(navSpy).toHaveBeenCalledWith('/home');
    });

    it('maps Google sign-in errors cleanly', async () => {
      const auth = TestBed.inject(AuthService);
      await auth.ready;

      const cases: Array<{ code: string; expected: RegExp }> = [
        { code: 'auth/popup-closed-by-user', expected: /annulée/i },
        { code: 'auth/popup-blocked', expected: /bloquée/i },
        { code: 'auth/unauthorized-domain', expected: /domaine/i },
        { code: 'auth/network-request-failed', expected: /réseau/i },
      ];

      for (const c of cases) {
        harness.adapter.signInWithPopup.and.rejectWith({ code: c.code, message: c.code });
        await expectAsync(auth.loginWithGoogle()).toBeRejectedWithError(c.expected);
      }
    });

    it('restores a Google session on startup and signs out non-Google legacy sessions', async () => {
      harness.setCurrentUser({
        uid: 'legacy-pwd-uid',
        email: 'legacy@classlink.test',
        displayName: 'Legacy User',
        providerData: [{ providerId: 'password' }],
      });

      const auth = TestBed.inject(AuthService);
      await auth.ready;

      expect(harness.adapter.signOut).toHaveBeenCalled();
      expect(auth.isAuthenticated()).toBeFalse();
      expect(auth.user()).toBeNull();
      expect(auth.profile()).toBeNull();
    });

    it('logs out cleanly, clears user and profile, and navigates to /', async () => {
      harness.setCurrentUser({
        uid: 'google-uid-1',
        email: 'sara.benali@gmail.com',
        displayName: 'Sara Benali',
        providerData: [{ providerId: 'google.com' }],
      });
      apiSpy.me.and.resolveTo({
        id: 'google-uid-1',
        nom: 'Benali',
        prenom: 'Sara',
        email: 'sara.benali@gmail.com',
      });

      const auth = TestBed.inject(AuthService);
      await auth.ready;
      expect(auth.isAuthenticated()).toBeTrue();

      const router = TestBed.inject(Router);
      const navSpy = spyOn(router, 'navigateByUrl').and.resolveTo(true);

      await auth.logout();

      expect(harness.adapter.signOut).toHaveBeenCalled();
      expect(auth.isAuthenticated()).toBeFalse();
      expect(auth.user()).toBeNull();
      expect(auth.profile()).toBeNull();
      expect(navSpy).toHaveBeenCalledWith('/');
    });
  });

  describe('LoginComponent Google-only UI', () => {
    it('shows loading state while signing in and displays Google error message on failure', async () => {
      let rejectLogin!: (e: Error) => void;
      const authStub = jasmine.createSpyObj<AuthService>('AuthService', ['loginWithGoogle']);
      authStub.loginWithGoogle.and.callFake(
        () =>
          new Promise<void>((_res, rej) => {
            rejectLogin = rej;
          }),
      );

      await TestBed.configureTestingModule({
        imports: [LoginComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(LoginComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;

      const googlePromise = fixture.componentInstance.google();
      fixture.detectChanges();
      expect(fixture.componentInstance.busy()).toBeTrue();
      expect(el.textContent).toContain('Connexion Google...');

      rejectLogin(new Error('La fenêtre Google a été bloquée par le navigateur.'));
      await googlePromise;
      fixture.detectChanges();

      expect(fixture.componentInstance.busy()).toBeFalse();
      expect(el.textContent).toContain('La fenêtre Google a été bloquée par le navigateur.');
    });
  });

  describe('Guards & Routes', () => {
    const createAuthForGuard = (authenticated: boolean) => ({
      ready: Promise.resolve(),
      isAuthenticated: () => authenticated,
    });

    it('redirects unauthenticated users from protected routes to /login', async () => {
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideRouter(routes),
          { provide: AuthService, useValue: createAuthForGuard(false) },
        ],
      });

      const router = TestBed.inject(Router);
      const res = await TestBed.runInInjectionContext(() => authGuard({} as never, {} as never));
      expect(res instanceof UrlTree).toBeTrue();
      expect(router.serializeUrl(res as UrlTree)).toBe('/login');
    });

    it('allows authenticated users on /home and redirects them away from guest routes to /home', async () => {
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideRouter(routes),
          { provide: AuthService, useValue: createAuthForGuard(true) },
        ],
      });

      const router = TestBed.inject(Router);
      expect(await TestBed.runInInjectionContext(() => authGuard({} as never, {} as never))).toBeTrue();

      const guestRes = await TestBed.runInInjectionContext(() => guestGuard({} as never, {} as never));
      expect(guestRes instanceof UrlTree).toBeTrue();
      expect(router.serializeUrl(guestRes as UrlTree)).toBe('/home');
    });

    it('contains no /verify-email route and maps ** to NotFoundComponent', async () => {
      expect(routes.find((r) => r.path === 'verify-email')).toBeUndefined();

      const wildcard = routes.find((r) => r.path === '**');
      expect(wildcard).toBeDefined();
      const loaded = await wildcard?.loadComponent?.();
      expect(loaded).toBe(NotFoundComponent);
    });
  });

  describe('Cloudinary security configuration', () => {
    it('keeps apiSecret and apiKey out of frontend environment', () => {
      const cloudinary = environment.cloudinary as Record<string, unknown>;
      expect(cloudinary['cloudName']).toBe('kikly524');
      expect(cloudinary['apiSecret']).toBeUndefined();
      expect(cloudinary['apiKey']).toBeUndefined();
    });

    it('uses backend signature endpoint for Cloudinary uploads', async () => {
      const apiSpy = jasmine.createSpyObj<ApiService>('ApiService', ['getCloudinarySignature']);
      apiSpy.getCloudinarySignature.and.resolveTo({
        cloudName: 'kikly524',
        apiKey: 'public-key',
        timestamp: '1700000000',
        folder: 'classlink',
        signature: 'server-sha1-signature',
      });

      const fetchSpy = spyOn(window, 'fetch').and.resolveTo(
        new Response(JSON.stringify({ secure_url: 'https://res.cloudinary.com/kikly524/raw/upload/doc.pdf' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), { provide: ApiService, useValue: apiSpy }],
      });

      const storage = TestBed.inject(FileStorageService);
      const url = await storage.uploadToCloudinary(new File(['hi'], 'doc.pdf', { type: 'application/pdf' }));
      expect(apiSpy.getCloudinarySignature).toHaveBeenCalledWith('classlink');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(url).toBe('https://res.cloudinary.com/kikly524/raw/upload/doc.pdf');
    });
  });
});
