import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ApiService } from './core/api.service';
import { AuthService, EmailNotVerifiedError } from './core/auth.service';
import { Classe, Inscription, Publication, Remise, Utilisateur } from './core/models';
import { StoreService } from './core/store.service';
import { ArchivedClassesComponent } from './pages/archived-classes.component';
import { ClassDetailComponent } from './pages/class-detail.component';
import { HomeComponent } from './pages/home.component';
import { LoginComponent } from './pages/login.component';

function makeClass(overrides: Partial<Classe> = {}): Classe {
  return {
    id: 'class-1',
    nom: 'Développement Web',
    description: '2026',
    matiere: 'INFORMATIQUE',
    codeAcces: 'ABC123',
    archivee: false,
    dateCreation: '2026-12-01T08:00:00',
    parametres: {
      publicationAnnonces: 'ENSEIGNANTS',
      commentaires: 'TOUS_LES_MEMBRES',
      codeAccesActif: true,
    },
    ...overrides,
  };
}

function makeInscription(overrides: Partial<Inscription> = {}): Inscription {
  return {
    id: 'ins-1',
    utilisateurId: 'user-1',
    classeId: 'class-1',
    role: 'ENSEIGNANT',
    nomUtilisateur: 'Dupont',
    prenomUtilisateur: 'Alice',
    emailUtilisateur: 'alice@classlink.test',
    notificationsActives: true,
    ...overrides,
  };
}

function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise((r) => setTimeout(r, 0));
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('ClassLink QA Business Rules', () => {
  let apiSpy: jasmine.SpyObj<ApiService>;
  let authStub: jasmine.SpyObj<AuthService> & {
    user: ReturnType<typeof signal<{ uid: string } | null>>;
    profile: ReturnType<typeof signal<Utilisateur | null>>;
    resendCooldownSeconds: ReturnType<typeof signal<number>>;
    isAuthenticated: ReturnType<typeof signal<boolean>>;
    isEmailVerified: ReturnType<typeof signal<boolean>>;
    isUnverifiedAuthenticated: ReturnType<typeof signal<boolean>>;
    pendingVerificationEmail: ReturnType<typeof signal<string>>;
  };

  beforeEach(() => {
    apiSpy = jasmine.createSpyObj<ApiService>('ApiService', [
      'getClasses',
      'getClass',
      'createClass',
      'joinClass',
      'getMembers',
      'getPublications',
      'createPublication',
      'canAnnounce',
      'canComment',
      'getComments',
      'getSubmissions',
      'getMySubmission',
      'getMySubmissions',
      'getNotifications',
      'archive',
      'deleteClass',
    ]);
    apiSpy.getClasses.and.resolveTo([]);
    apiSpy.getMembers.and.resolveTo([]);
    apiSpy.getPublications.and.resolveTo([]);
    apiSpy.canAnnounce.and.resolveTo({ allowed: true });
    apiSpy.canComment.and.resolveTo({ allowed: true });
    apiSpy.getComments.and.resolveTo([]);
    apiSpy.getSubmissions.and.resolveTo([]);
    apiSpy.getMySubmission.and.resolveTo(null);
    apiSpy.getMySubmissions.and.resolveTo([]);
    apiSpy.getNotifications.and.resolveTo([]);

    const authMethods = jasmine.createSpyObj<AuthService>('AuthService', [
      'login',
      'loginWithGoogle',
      'signup',
      'resendVerification',
      'refreshVerificationStatus',
      'resetPassword',
      'fullName',
      'photoUrl',
    ]);
    authMethods.fullName.and.returnValue('Alice Dupont');
    authMethods.photoUrl.and.returnValue(null);

    authStub = Object.assign(authMethods, {
      user: signal<{ uid: string } | null>({ uid: 'user-1' }),
      profile: signal<Utilisateur | null>({
        id: 'user-1',
        nom: 'Dupont',
        prenom: 'Alice',
        email: 'alice@classlink.test',
      }),
      resendCooldownSeconds: signal(0),
      isAuthenticated: signal(true),
      isEmailVerified: signal(true),
      isUnverifiedAuthenticated: signal(false),
      pendingVerificationEmail: signal(''),
    });
  });

  describe('Role lock inside a class (ClassDetailComponent)', () => {
    it('locks a teacher to ENSEIGNANT view even when navbar toggle starts at ETUDIANT, and exits on switch', async () => {
      const cls = makeClass({ id: 'class-t' });
      const members = [makeInscription({ classeId: 'class-t', utilisateurId: 'user-1', role: 'ENSEIGNANT' })];
      apiSpy.getClass.and.resolveTo(cls);
      apiSpy.getMembers.and.resolveTo(members);

      await TestBed.configureTestingModule({
        imports: [ClassDetailComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: ApiService, useValue: apiSpy },
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const store = TestBed.inject(StoreService);
      const router = TestBed.inject(Router);
      const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

      store.setRole('ETUDIANT');

      const fixture = TestBed.createComponent(ClassDetailComponent);
      fixture.componentRef.setInput('id', 'class-t');
      await settle(fixture);

      const comp = fixture.componentInstance;
      expect(comp.myRole()).toBe('ENSEIGNANT');
      expect(comp.isTeacherView()).toBeTrue();
      expect(store.viewRole()).toBe('ENSEIGNANT');
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('ABC123');

      store.setRole('ETUDIANT');
      await settle(fixture);
      expect(navSpy).toHaveBeenCalledWith(['/home']);
    });

    it('locks a student to ETUDIANT view, skips teacher submissions fetch, and exits on switch', async () => {
      const cls = makeClass({ id: 'class-s' });
      const members = [
        makeInscription({ id: 'ins-t', classeId: 'class-s', utilisateurId: 'prof-9', role: 'ENSEIGNANT' }),
        makeInscription({ id: 'ins-s', classeId: 'class-s', utilisateurId: 'user-1', role: 'ETUDIANT' }),
      ];
      const devoir: Publication = {
        id: 'dev-1',
        classeId: 'class-s',
        auteurId: 'prof-9',
        nomAuteur: 'Prof',
        type: 'DEVOIR',
        titre: 'TP1',
        contenu: 'Enonce',
        datePublication: '2026-12-01T10:00:00',
        dateLimite: '2030-01-10T12:00:00',
        bareme: 20,
      };
      apiSpy.getClass.and.resolveTo(cls);
      apiSpy.getMembers.and.resolveTo(members);
      apiSpy.getPublications.and.resolveTo([devoir]);
      apiSpy.canAnnounce.and.resolveTo({ allowed: false });

      await TestBed.configureTestingModule({
        imports: [ClassDetailComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: ApiService, useValue: apiSpy },
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const store = TestBed.inject(StoreService);
      const router = TestBed.inject(Router);
      const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

      store.setRole('ENSEIGNANT');

      const fixture = TestBed.createComponent(ClassDetailComponent);
      fixture.componentRef.setInput('id', 'class-s');
      await settle(fixture);

      const comp = fixture.componentInstance;
      expect(comp.myRole()).toBe('ETUDIANT');
      expect(comp.isTeacherView()).toBeFalse();
      expect(store.viewRole()).toBe('ETUDIANT');
      expect(apiSpy.getSubmissions).not.toHaveBeenCalled();
      expect(apiSpy.getMySubmission).toHaveBeenCalledWith('dev-1');
      expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('ABC123');

      store.setRole('ENSEIGNANT');
      await settle(fixture);
      expect(navSpy).toHaveBeenCalledWith(['/home']);
    });
  });

  describe('Store role isolation (StoreService)', () => {
    it('does not leak classes without loaded memberships and isolates ENSEIGNANT vs ETUDIANT', async () => {
      await TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: ApiService, useValue: apiSpy },
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const store = TestBed.inject(StoreService);
      const cTeacher = makeClass({ id: 'c1', nom: 'Cours Prof', archivee: false });
      const cStudent = makeClass({ id: 'c2', nom: 'Cours Eleve', archivee: false });
      const cArchivedTeacher = makeClass({ id: 'c3', nom: 'Archive Prof', archivee: true });
      const cUnknown = makeClass({ id: 'c4', nom: 'Sans membres', archivee: false });

      store.classes.set([cTeacher, cStudent, cArchivedTeacher, cUnknown]);
      store.membersByClass.set({});

      store.setRole('ENSEIGNANT');
      expect(store.roleClasses()).toEqual([]);
      expect(store.archivedClasses()).toEqual([]);

      store.membersByClass.set({
        c1: [makeInscription({ classeId: 'c1', utilisateurId: 'user-1', role: 'ENSEIGNANT' })],
        c2: [makeInscription({ classeId: 'c2', utilisateurId: 'user-1', role: 'ETUDIANT' })],
        c3: [makeInscription({ classeId: 'c3', utilisateurId: 'user-1', role: 'ENSEIGNANT' })],
      });

      store.setRole('ENSEIGNANT');
      expect(store.roleClasses().map((c) => c.id)).toEqual(['c1']);
      expect(store.archivedClasses().map((c) => c.id)).toEqual(['c3']);

      store.setRole('ETUDIANT');
      expect(store.roleClasses().map((c) => c.id)).toEqual(['c2']);
      expect(store.archivedClasses()).toEqual([]);
    });
  });

  describe('Past date disabled & rejected (ClassDetailComponent)', () => {
    it('binds minDateLimite on datetime-local inputs, blocks past deadlines, and allows future deadlines', async () => {
      const cls = makeClass({ id: 'c-date' });
      const members = [makeInscription({ classeId: 'c-date', utilisateurId: 'user-1', role: 'ENSEIGNANT' })];
      apiSpy.getClass.and.resolveTo(cls);
      apiSpy.getMembers.and.resolveTo(members);
      apiSpy.createPublication.and.callFake(async (_cid, p) => ({
        id: 'pub-new',
        classeId: 'c-date',
        auteurId: 'user-1',
        nomAuteur: 'Alice Dupont',
        type: p.type,
        titre: p.titre,
        contenu: p.contenu,
        datePublication: '2026-12-04T20:00:00',
        dateLimite: p.dateLimite ?? null,
        bareme: p.bareme ?? null,
      }));

      await TestBed.configureTestingModule({
        imports: [ClassDetailComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: ApiService, useValue: apiSpy },
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(ClassDetailComponent);
      fixture.componentRef.setInput('id', 'c-date');
      await settle(fixture);

      const comp = fixture.componentInstance;
      expect(comp.minDateLimite()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

      // Open stream composer in DEVOIR mode and inspect [min] on the datetime-local input
      comp.openComposer();
      comp.type = 'DEVOIR';
      comp.titre = 'Devoir Test';
      fixture.detectChanges();

      const streamInput = (fixture.nativeElement as HTMLElement).querySelector(
        'input[name="limite"]',
      ) as HTMLInputElement | null;
      expect(streamInput).not.toBeNull();
      expect(streamInput?.min).toBe(comp.minDateLimite());

      // Open modal and inspect [min] on modal datetime-local input
      comp.openCreateWorkModal();
      fixture.detectChanges();
      const modalInput = (fixture.nativeElement as HTMLElement).querySelector(
        'input[name="wlimite"]',
      ) as HTMLInputElement | null;
      expect(modalInput).not.toBeNull();
      expect(modalInput?.min).toBe(comp.minDateLimite());

      // Past date is rejected client-side without calling API
      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
      comp.titre = 'Devoir en retard';
      comp.dateLimite = toLocalInput(yesterday);
      await comp.publish();
      expect(comp.publishError()).toContain('antérieure');
      expect(apiSpy.createPublication).not.toHaveBeenCalled();

      // Future date calls API
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      comp.dateLimite = toLocalInput(tomorrow);
      await comp.publish();
      expect(comp.publishError()).toBe('');
      expect(apiSpy.createPublication).toHaveBeenCalledTimes(1);
    });
  });

  describe('Duplicate class name constraint & teacher join error (HomeComponent)', () => {
    it('rejects duplicate class names (case/whitespace/archived) and surfaces join rejection', async () => {
      const activeCls = makeClass({ id: 'c-1', nom: 'Algèbre Linéaire', archivee: false });
      const archivedCls = makeClass({ id: 'c-2', nom: 'Base de Données', archivee: true });
      apiSpy.getClasses.and.resolveTo([activeCls, archivedCls]);
      apiSpy.getMembers.and.callFake(async (cid: string) => [
        makeInscription({ classeId: cid, utilisateurId: 'user-1', role: 'ENSEIGNANT' }),
      ]);
      apiSpy.createClass.and.resolveTo(makeClass({ id: 'c-3', nom: 'Réseaux' }));
      apiSpy.joinClass.and.rejectWith(
        new Error("Vous êtes l'enseignant de cette classe : vous ne pouvez pas la rejoindre en tant qu'étudiant"),
      );

      await TestBed.configureTestingModule({
        imports: [HomeComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: ApiService, useValue: apiSpy },
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const store = TestBed.inject(StoreService);
      const router = TestBed.inject(Router);
      const navSpy = spyOn(router, 'navigate').and.resolveTo(true);
      await store.refresh();

      const fixture = TestBed.createComponent(HomeComponent);
      fixture.detectChanges();
      const home = fixture.componentInstance;

      // Exact, case-insensitive, extra-space, and archived duplicates all blocked
      for (const dup of ['Algèbre Linéaire', 'algèbre linéaire', '  Algèbre   Linéaire ', 'Base de Données']) {
        home.openCreateModal();
        home.nom = dup;
        await home.create();
        expect(home.modalError()).toContain('déjà une classe');
        expect(apiSpy.createClass).not.toHaveBeenCalled();
      }

      // Distinct name succeeds
      home.openCreateModal();
      home.nom = 'Réseaux';
      await home.create();
      expect(apiSpy.createClass).toHaveBeenCalledWith('Réseaux', '', '');
      expect(navSpy).toHaveBeenCalledWith(['/classes', 'c-3']);

      // Teacher joining own class surfaces backend error without navigating
      navSpy.calls.reset();
      home.openJoinModal();
      home.code = 'ABC123';
      await home.join();
      expect(home.modalError()).toContain('enseignant');
      expect(navSpy).not.toHaveBeenCalled();
    });
  });

  describe('Email verification flow (LoginComponent)', () => {
    it('navigates to /verify-email after signup and shows resend option for unverified login without password dependency', async () => {
      authStub.signup.and.resolveTo();
      authStub.login.and.rejectWith(new EmailNotVerifiedError('nouveau@gmail.com'));

      await TestBed.configureTestingModule({
        imports: [LoginComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const router = TestBed.inject(Router);
      const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

      const fixture = TestBed.createComponent(LoginComponent);
      const comp = fixture.componentInstance;

      // Signup flow
      comp.mode.set('signup');
      comp.prenom = 'Sara';
      comp.nom = 'Benali';
      comp.email = 'sara.benali@gmail.com';
      comp.password = 'Secret123';
      comp.confirmPassword = 'Secret123';
      await comp.submit();
      fixture.detectChanges();

      expect(authStub.signup).toHaveBeenCalledWith('Sara', 'Benali', 'sara.benali@gmail.com', 'Secret123');
      expect(comp.password).toBe('');
      expect(comp.confirmPassword).toBe('');
      expect(navSpy).toHaveBeenCalledWith(['/verify-email'], { queryParams: { registered: '1' } });

      // Login rejected when email not verified (even if password is cleared afterwards)
      comp.mode.set('login');
      comp.email = 'nouveau@gmail.com';
      comp.password = 'Secret123';
      await comp.submit();
      comp.password = '';
      fixture.detectChanges();

      expect(comp.error()).toContain("n'est pas encore vérifiée");
      expect(comp.canResend()).toBeTrue();
    });

    it('opens Mot de passe oublié mode, sends reset email, and returns to login', async () => {
      authStub.resetPassword.and.resolveTo();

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
      fixture.detectChanges();

      comp.email = 'zakariyalaswad@gmail.com';
      comp.openForgotMode();
      fixture.detectChanges();

      expect(comp.mode()).toBe('forgot');
      const el = fixture.nativeElement as HTMLElement;
      expect(el.textContent).toContain("Envoyer l'email de réinitialisation");

      await comp.submit();
      fixture.detectChanges();

      expect(authStub.resetPassword).toHaveBeenCalledWith('zakariyalaswad@gmail.com');
      expect(comp.info()).toContain('réinitialisation');

      comp.backToLogin();
      fixture.detectChanges();
      expect(comp.mode()).toBe('login');
    });
  });

  describe('Archived classes role actions (ArchivedClassesComponent)', () => {
    it('shows Désarchiver & Supprimer only for ENSEIGNANT and read-only message for ETUDIANT', async () => {
      await TestBed.configureTestingModule({
        imports: [ArchivedClassesComponent],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          { provide: ApiService, useValue: apiSpy },
          { provide: AuthService, useValue: authStub },
        ],
      }).compileComponents();

      const store = TestBed.inject(StoreService);
      const cArchT = makeClass({ id: 'arch-t', nom: 'Arch Prof', archivee: true });
      const cArchS = makeClass({ id: 'arch-s', nom: 'Arch Eleve', archivee: true });
      store.classes.set([cArchT, cArchS]);
      store.membersByClass.set({
        'arch-t': [makeInscription({ classeId: 'arch-t', utilisateurId: 'user-1', role: 'ENSEIGNANT' })],
        'arch-s': [makeInscription({ classeId: 'arch-s', utilisateurId: 'user-1', role: 'ETUDIANT' })],
      });

      const fixture = TestBed.createComponent(ArchivedClassesComponent);

      store.setRole('ENSEIGNANT');
      fixture.detectChanges();
      let text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toContain('Désarchiver');
      expect(text).toContain('Supprimer');

      store.setRole('ETUDIANT');
      fixture.detectChanges();
      text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).not.toContain('Désarchiver');
      expect(text).not.toContain('Supprimer');
      expect(text).toContain('lecture seule');
    });
  });
});
