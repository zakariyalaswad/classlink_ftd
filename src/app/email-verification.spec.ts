import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router, UrlTree } from '@angular/router';
import { Auth, GoogleAuthProvider, User, UserCredential } from 'firebase/auth';
import { environment } from '../environments/environment';
import { routes } from './app.routes';
import { ApiService } from './core/api.service';
import {
  AuthService,
  EmailNotVerifiedError,
  FIREBASE_AUTH_ADAPTER,
  FirebaseAuthAdapter,
} from './core/auth.service';
import { FileStorageService } from './core/file-storage.service';
import { authGuard, guestGuard } from './core/guards';
import { Utilisateur } from './core/models';
import { LoginComponent } from './pages/login.component';
import { NotFoundComponent } from './pages/not-found.component';
import { VerifyEmailComponent } from './pages/verify-email.component';

interface MutableMockUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
}

function createFirebaseAdapterHarness() {
  const fakeAuth = { languageCode: 'fr', currentUser: null as User | null } as unknown as Auth;
  let listener: ((user: User | null) => void) | null = null;
  let currentMockUser: MutableMockUser | null = null;

  const setCurrentUser = (u: MutableMockUser | null) => {
    currentMockUser = u;
    (fakeAuth as unknown as { currentUser: User | null }).currentUser = u as unknown as User | null;
  };

  const adapter: jasmine.SpyObj<FirebaseAuthAdapter> = jasmine.createSpyObj<FirebaseAuthAdapter>(
    'FirebaseAuthAdapter',
    [
      'getAuth',
      'onAuthStateChanged',
      'createUserWithEmailAndPassword',
      'signInWithEmailAndPassword',
      'signInWithPopup',
      'signOut',
      'updateProfile',
      'sendEmailVerification',
      'sendPasswordResetEmail',
      'reload',
      'getIdToken',
      'getIdTokenResult',
      'createGoogleProvider',
    ],
  );

  adapter.getAuth.and.returnValue(fakeAuth);
  adapter.onAuthStateChanged.and.callFake((_auth, cb) => {
    listener = cb;
    queueMicrotask(() => cb(currentMockUser as unknown as User | null));
    return () => {
      listener = null;
    };
  });
  adapter.createUserWithEmailAndPassword.and.callFake(async (_auth, email) => {
    const u: MutableMockUser = { uid: 'uid-new', email, displayName: null, emailVerified: false };
    setCurrentUser(u);
    return { user: u as unknown as User } as UserCredential;
  });
  adapter.signInWithEmailAndPassword.and.callFake(async (_auth, email) => {
    const u: MutableMockUser = currentMockUser ?? {
      uid: 'uid-login',
      email,
      displayName: 'Test User',
      emailVerified: false,
    };
    setCurrentUser(u);
    return { user: u as unknown as User } as UserCredential;
  });
  adapter.signInWithPopup.and.callFake(async () => {
    const u: MutableMockUser = currentMockUser ?? {
      uid: 'uid-google',
      email: 'google@classlink.test',
      displayName: 'Google User',
      emailVerified: true,
    };
    setCurrentUser(u);
    return { user: u as unknown as User } as UserCredential;
  });
  adapter.signOut.and.callFake(async () => {
    setCurrentUser(null);
  });
  adapter.updateProfile.and.callFake(async (u, profile) => {
    (u as unknown as MutableMockUser).displayName = profile.displayName ?? null;
  });
  adapter.sendEmailVerification.and.resolveTo();
  adapter.sendPasswordResetEmail.and.resolveTo();
  adapter.reload.and.resolveTo();
  adapter.getIdToken.and.resolveTo('fresh-firebase-id-token');
  adapter.getIdTokenResult.and.callFake(async (u) => ({
    claims: { email_verified: (u as unknown as MutableMockUser).emailVerified },
  }));
  adapter.createGoogleProvider.and.returnValue({} as GoogleAuthProvider);

  return {
    adapter,
    fakeAuth,
    setCurrentUser,
    getCurrentUser: () => currentMockUser,
    emitAuthState: (u: MutableMockUser | null) => {
      setCurrentUser(u);
      listener?.(u as unknown as User | null);
    },
  };
}

describe('Firebase Email Verification, Resend, Guards & Security', () => {
  describe('AuthService verification & resend workflow', () => {
    let apiSpy: jasmine.SpyObj<ApiService>;
    let fileStorageSpy: jasmine.SpyObj<FileStorageService>;
    let harness: ReturnType<typeof createFirebaseAdapterHarness>;

    beforeEach(() => {
      apiSpy = jasmine.createSpyObj<ApiService>('ApiService', ['me', 'register', 'forgotPassword']);
      apiSpy.me.and.resolveTo({
        id: 'uid-new',
        nom: 'Benali',
        prenom: 'Sara',
        email: 'sara@classlink.test',
      });
      apiSpy.register.and.resolveTo({
        id: 'uid-new',
        nom: 'Benali',
        prenom: 'Sara',
        email: 'sara@classlink.test',
      });
      apiSpy.forgotPassword.and.resolveTo({ message: 'ok' });

      fileStorageSpy = jasmine.createSpyObj<FileStorageService>('FileStorageService', [
        'getFile',
        'saveFile',
        'removeFile',
      ]);
      fileStorageSpy.getFile.and.resolveTo('');
      fileStorageSpy.saveFile.and.resolveTo();

      harness = createFirebaseAdapterHarness();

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

    it('sends Firebase verification email on signup with /verify-email continue URL and keeps session for resend', async () => {
      const auth = TestBed.inject(AuthService);
      await auth.ready;

      await auth.signup('Sara', 'Benali', 'sara@classlink.test', 'Secret123');

      expect(harness.adapter.createUserWithEmailAndPassword).toHaveBeenCalled();
      expect(harness.adapter.sendEmailVerification).toHaveBeenCalledTimes(1);
      const actionSettings = harness.adapter.sendEmailVerification.calls.mostRecent().args[1];
      expect(actionSettings?.url).toBe(`${window.location.origin}/verify-email?source=firebase`);
      expect(actionSettings?.handleCodeInApp).toBeFalse();
      expect(harness.adapter.signOut).not.toHaveBeenCalled();
      expect(apiSpy.register).toHaveBeenCalledWith('Benali', 'Sara');

      // Unverified user is tracked in firebaseUser, NOT allowed as verified user
      expect(auth.isAuthenticated()).toBeTrue();
      expect(auth.isEmailVerified()).toBeFalse();
      expect(auth.isUnverifiedAuthenticated()).toBeTrue();
      expect(auth.user()).toBeNull();
      expect(auth.resendCooldownSeconds()).toBe(60);
    });

    it('reloads Firebase user, refreshes ID token with forceRefresh=true, and unlocks user after verification', async () => {
      const mockUser: MutableMockUser = {
        uid: 'uid-1',
        email: 'sara@classlink.test',
        displayName: 'Sara Benali',
        emailVerified: false,
      };
      harness.setCurrentUser(mockUser);

      const auth = TestBed.inject(AuthService);
      await auth.ready;
      expect(auth.isUnverifiedAuthenticated()).toBeTrue();
      expect(auth.user()).toBeNull();

      // Simulate user verifying email in another tab/browser, then reloading
      harness.adapter.reload.and.callFake(async () => {
        mockUser.emailVerified = true;
      });

      const status = await auth.refreshVerificationStatus();

      expect(harness.adapter.reload).toHaveBeenCalled();
      expect(harness.adapter.getIdToken).toHaveBeenCalledWith(jasmine.anything(), true);
      expect(status).toEqual({ authenticated: true, verified: true, email: 'sara@classlink.test' });
      expect(auth.isEmailVerified()).toBeTrue();
      expect(auth.user()).not.toBeNull();
      expect(auth.profile()?.email).toBe('sara@classlink.test');
    });

    it('enforces 60-second cooldown on resendVerification and allows resending once cooldown expires', async () => {
      const mockUser: MutableMockUser = {
        uid: 'uid-2',
        email: 'resend@classlink.test',
        displayName: 'Test',
        emailVerified: false,
      };
      harness.setCurrentUser(mockUser);

      const auth = TestBed.inject(AuthService);
      await auth.ready;

      jasmine.clock().install();
      try {
        jasmine.clock().mockDate(new Date(2026, 11, 5, 10, 0, 0));

        const res1 = await auth.resendVerification();
        expect(res1).toEqual({ status: 'sent', email: 'resend@classlink.test' });
        expect(auth.resendCooldownSeconds()).toBe(60);

        // Immediate retry blocked
        await expectAsync(auth.resendVerification()).toBeRejectedWithError(/patienter/i);
        expect(harness.adapter.sendEmailVerification).toHaveBeenCalledTimes(1);

        // Advance 30s -> still blocked
        jasmine.clock().tick(30_000);
        expect(auth.resendCooldownSeconds()).toBe(30);
        await expectAsync(auth.resendVerification()).toBeRejectedWithError(/30 seconde/);

        // Advance remaining 30s -> cooldown reaches 0 and resend works again
        jasmine.clock().tick(30_000);
        expect(auth.resendCooldownSeconds()).toBe(0);

        const res2 = await auth.resendVerification();
        expect(res2).toEqual({ status: 'sent', email: 'resend@classlink.test' });
        expect(harness.adapter.sendEmailVerification).toHaveBeenCalledTimes(2);
      } finally {
        auth.clearResendCooldown();
        jasmine.clock().uninstall();
      }
    });

    it('requires re-login when unauthenticated user attempts resendVerification', async () => {
      const auth = TestBed.inject(AuthService);
      await auth.ready;

      await expectAsync(auth.resendVerification()).toBeRejectedWithError(/reconnecter/i);
    });

    it('maps all Firebase verification and resend errors clearly', async () => {
      const mockUser: MutableMockUser = {
        uid: 'uid-err',
        email: 'err@classlink.test',
        displayName: 'Err',
        emailVerified: false,
      };
      harness.setCurrentUser(mockUser);

      const auth = TestBed.inject(AuthService);
      await auth.ready;

      const cases: Array<{ code: string; expected: RegExp }> = [
        { code: 'auth/too-many-requests', expected: /trop de tentatives/i },
        { code: 'auth/network-request-failed', expected: /réseau/i },
        { code: 'auth/unauthorized-continue-uri', expected: /domaine de redirection/i },
        { code: 'auth/invalid-continue-uri', expected: /url de redirection/i },
        { code: 'auth/invalid-user-token', expected: /session a expiré/i },
        { code: 'auth/user-token-expired', expected: /session a expiré/i },
      ];

      for (const c of cases) {
        auth.clearResendCooldown();
        harness.setCurrentUser(mockUser);
        harness.adapter.sendEmailVerification.and.rejectWith({ code: c.code, message: c.code });
        await expectAsync(auth.resendVerification()).toBeRejectedWithError(c.expected);
      }
    });

    it('keeps unverified user signed in on login failure so resend works without stored password', async () => {
      harness.setCurrentUser({
        uid: 'uid-unv',
        email: 'unv@classlink.test',
        displayName: 'Unv',
        emailVerified: false,
      });

      const auth = TestBed.inject(AuthService);
      await auth.ready;
      const router = TestBed.inject(Router);
      const navSpy = spyOn(router, 'navigateByUrl').and.resolveTo(true);

      await expectAsync(auth.login('unv@classlink.test', 'Secret123')).toBeRejectedWithError(
        EmailNotVerifiedError,
      );
      expect(harness.adapter.signOut).not.toHaveBeenCalled();
      expect(auth.isUnverifiedAuthenticated()).toBeTrue();
      expect(navSpy).not.toHaveBeenCalled();

      // Resend works directly without passing any password
      const resendRes = await auth.resendVerification();
      expect(resendRes.status).toBe('sent');
    });
  });

  describe('VerifyEmailComponent states & actions', () => {
    let authStub: jasmine.SpyObj<AuthService> & {
      firebaseUser: ReturnType<typeof signal<User | null>>;
      isAuthenticated: ReturnType<typeof signal<boolean>>;
      isEmailVerified: ReturnType<typeof signal<boolean>>;
      isUnverifiedAuthenticated: ReturnType<typeof signal<boolean>>;
      resendCooldownSeconds: ReturnType<typeof signal<number>>;
      ready: Promise<void>;
    };

    const setupVerify = async (queryParams: Record<string, string>) => {
      const methods = jasmine.createSpyObj<AuthService>('AuthService', [
        'refreshVerificationStatus',
        'resendVerification',
        'logout',
      ]);
      methods.logout.and.resolveTo();

      authStub = Object.assign(methods, {
        firebaseUser: signal<User | null>({ email: 'sara@classlink.test', emailVerified: false } as User),
        isAuthenticated: signal(true),
        isEmailVerified: signal(false),
        isUnverifiedAuthenticated: signal(true),
        resendCooldownSeconds: signal(0),
        ready: Promise.resolve(),
      });

      await TestBed.configureTestingModule({
        imports: [VerifyEmailComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: AuthService, useValue: authStub },
          {
            provide: ActivatedRoute,
            useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } },
          },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(VerifyEmailComponent);
      await fixture.componentInstance.ngOnInit();
      fixture.detectChanges();
      return fixture;
    };

    it('displays verification success when Firebase redirects back and reload confirms emailVerified=true', async () => {
      const fixture = await setupVerify({ source: 'firebase' });
      authStub.refreshVerificationStatus.and.callFake(async () => {
        authStub.isEmailVerified.set(true);
        authStub.isUnverifiedAuthenticated.set(false);
        return { authenticated: true, verified: true, email: 'sara@classlink.test' };
      });

      await fixture.componentInstance.ngOnInit();
      fixture.detectChanges();

      expect(fixture.componentInstance.state()).toBe('verified');
      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toContain('Email vérifié avec succès');
      expect(text).toContain('Accéder à mon espace');
    });

    it('displays invalid/expired link state for error params and unverified callback', async () => {
      const fixtureExpired = await setupVerify({ error: 'expired' });
      expect(fixtureExpired.componentInstance.state()).toBe('invalid-link');
      expect((fixtureExpired.nativeElement as HTMLElement).textContent).toContain('invalide ou expiré');

      TestBed.resetTestingModule();
      const fixtureFalseCallback = await setupVerify({ source: 'firebase' });
      authStub.refreshVerificationStatus.and.resolveTo({
        authenticated: true,
        verified: false,
        email: 'sara@classlink.test',
      });
      await fixtureFalseCallback.componentInstance.ngOnInit();
      fixtureFalseCallback.detectChanges();

      expect(fixtureFalseCallback.componentInstance.state()).toBe('invalid-link');
    });

    it('displays already-verified state when verified user opens /verify-email directly', async () => {
      const fixture = await setupVerify({});
      authStub.isEmailVerified.set(true);
      authStub.isUnverifiedAuthenticated.set(false);

      await fixture.componentInstance.ngOnInit();
      fixture.detectChanges();

      expect(fixture.componentInstance.state()).toBe('already-verified');
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('déjà vérifiée');
    });

    it('displays verification error state when error=server or refresh throws', async () => {
      const fixture = await setupVerify({ error: 'unknown', message: 'Erreur Firebase' });
      expect(fixture.componentInstance.state()).toBe('error');
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Erreur Firebase');
    });

    it('handles pending state, manual "I verified my email" check, and resend button', async () => {
      const fixture = await setupVerify({ registered: '1' });
      expect(fixture.componentInstance.state()).toBe('pending');
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Compte créé');

      authStub.resendVerification.and.callFake(async () => {
        authStub.resendCooldownSeconds.set(60);
        return { status: 'sent', email: 'sara@classlink.test' };
      });
      await fixture.componentInstance.resend();
      fixture.detectChanges();
      expect(fixture.componentInstance.info()).toContain('nouvel email');
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Renvoyer dans 60s');

      authStub.refreshVerificationStatus.and.callFake(async () => {
        authStub.isEmailVerified.set(true);
        authStub.isUnverifiedAuthenticated.set(false);
        return { authenticated: true, verified: true, email: 'sara@classlink.test' };
      });
      await fixture.componentInstance.checkStatus();
      fixture.detectChanges();
      expect(fixture.componentInstance.state()).toBe('verified');
    });
  });

  describe('LoginComponent resend workflow', () => {
    it('shows resend button on EmailNotVerifiedError, displays cooldown and error feedback', async () => {
      const authStub = Object.assign(
        jasmine.createSpyObj<AuthService>('AuthService', ['login', 'resendVerification', 'resetPassword']),
        {
          resendCooldownSeconds: signal(0),
        },
      );
      authStub.login.and.rejectWith(new EmailNotVerifiedError('user@classlink.test'));
      authStub.resendVerification.and.callFake(async () => {
        authStub.resendCooldownSeconds.set(60);
        return { status: 'sent', email: 'user@classlink.test' };
      });

      await TestBed.configureTestingModule({
        imports: [LoginComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(LoginComponent);
      const comp = fixture.componentInstance;
      comp.email = 'user@classlink.test';
      comp.password = 'Secret123';
      await comp.submit();
      fixture.detectChanges();

      expect(comp.canResend()).toBeTrue();
      await comp.resend();
      fixture.detectChanges();

      expect(authStub.resendVerification).toHaveBeenCalled();
      expect(comp.info()).toContain('nouvel email de vérification');
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Renvoyer dans 60s');
    });
  });

  describe('Angular guards and routes (no redirect loops)', () => {
    const createAuthForGuard = (opts: { verified: boolean; unverifiedAuth: boolean }) => ({
      ready: Promise.resolve(),
      isEmailVerified: () => opts.verified,
      isUnverifiedAuthenticated: () => opts.unverifiedAuth,
    });

    it('blocks unverified users from /home and redirects to /verify-email', async () => {
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideRouter(routes),
          { provide: AuthService, useValue: createAuthForGuard({ verified: false, unverifiedAuth: true }) },
        ],
      });

      const router = TestBed.inject(Router);
      const result = await TestBed.runInInjectionContext(() => authGuard({} as never, {} as never));
      expect(result instanceof UrlTree).toBeTrue();
      expect(router.serializeUrl(result as UrlTree)).toBe('/verify-email');
    });

    it('redirects anonymous users from /home to /login', async () => {
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideRouter(routes),
          { provide: AuthService, useValue: createAuthForGuard({ verified: false, unverifiedAuth: false }) },
        ],
      });

      const router = TestBed.inject(Router);
      const result = await TestBed.runInInjectionContext(() => authGuard({} as never, {} as never));
      expect(result instanceof UrlTree).toBeTrue();
      expect(router.serializeUrl(result as UrlTree)).toBe('/login');
    });

    it('allows verified users on /home and redirects verified users away from guest routes without loop', async () => {
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideRouter(routes),
          { provide: AuthService, useValue: createAuthForGuard({ verified: true, unverifiedAuth: false }) },
        ],
      });

      const router = TestBed.inject(Router);
      const authResult = await TestBed.runInInjectionContext(() => authGuard({} as never, {} as never));
      expect(authResult).toBeTrue();

      const guestResult = await TestBed.runInInjectionContext(() => guestGuard({} as never, {} as never));
      expect(guestResult instanceof UrlTree).toBeTrue();
      expect(router.serializeUrl(guestResult as UrlTree)).toBe('/home');
    });

    it('guestGuard allows unverified authenticated users on /login without redirecting to /home', async () => {
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideRouter(routes),
          { provide: AuthService, useValue: createAuthForGuard({ verified: false, unverifiedAuth: true }) },
        ],
      });

      const guestResult = await TestBed.runInInjectionContext(() => guestGuard({} as never, {} as never));
      expect(guestResult).toBeTrue();
    });

    it('configures /verify-email openly without guards and maps ** to NotFoundComponent', async () => {
      const verifyRoute = routes.find((r) => r.path === 'verify-email');
      expect(verifyRoute).toBeDefined();
      expect(verifyRoute?.canActivate).toBeUndefined();

      const wildcard = routes.find((r) => r.path === '**');
      expect(wildcard).toBeDefined();
      expect(wildcard?.redirectTo).toBeUndefined();
      const loaded = await wildcard?.loadComponent?.();
      expect(loaded).toBe(NotFoundComponent);
    });
  });

  describe('Cloudinary security review', () => {
    it('does not expose apiSecret or apiKey in frontend environment', () => {
      const cloudinary = environment.cloudinary as Record<string, unknown>;
      expect(cloudinary['cloudName']).toBe('kikly524');
      expect(cloudinary['apiSecret']).toBeUndefined();
      expect(cloudinary['apiKey']).toBeUndefined();
    });

    it('requests upload signature from backend ApiService instead of signing client-side', async () => {
      const apiSpy = jasmine.createSpyObj<ApiService>('ApiService', ['getCloudinarySignature']);
      apiSpy.getCloudinarySignature.and.resolveTo({
        cloudName: 'kikly524',
        apiKey: 'public-key',
        timestamp: '1700000000',
        folder: 'classlink',
        signature: 'server-sha1-signature',
      });

      const fetchSpy = spyOn(window, 'fetch').and.resolveTo(
        new Response(JSON.stringify({ secure_url: 'https://res.cloudinary.com/kikly524/raw/upload/test.pdf' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), { provide: ApiService, useValue: apiSpy }],
      });

      const storage = TestBed.inject(FileStorageService);
      const file = new File(['hello'], 'cours.pdf', { type: 'application/pdf' });
      const url = await storage.uploadToCloudinary(file, 'classlink');

      expect(apiSpy.getCloudinarySignature).toHaveBeenCalledWith('classlink');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(url).toBe('https://res.cloudinary.com/kikly524/raw/upload/test.pdf');
    });
  });
});
