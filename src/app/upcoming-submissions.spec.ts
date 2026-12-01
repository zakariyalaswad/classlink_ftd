import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiService } from './core/api.service';
import { AuthService } from './core/auth.service';
import { Classe, Inscription, Publication, Remise, Utilisateur } from './core/models';
import { StoreService } from './core/store.service';
import { ClassDetailComponent } from './pages/class-detail.component';
import { HomeComponent } from './pages/home.component';
import { PublicationCardComponent } from './pages/publication-card.component';

describe('À rendre bientôt submission removal', () => {
  let apiSpy: jasmine.SpyObj<ApiService>;
  let store: StoreService;

  const mockClass: Classe = {
    id: 'class-1',
    nom: 'Développement Web',
    description: '2026',
    matiere: 'INFORMATIQUE',
    codeAcces: 'CL-WEB26',
    archivee: false,
    dateCreation: '2026-12-01T08:00:00',
    parametres: {
      publicationAnnonces: 'ENSEIGNANTS',
      commentaires: 'TOUS_LES_MEMBRES',
      codeAccesActif: true,
    },
  };

  const mockMembers: Inscription[] = [
    {
      id: 'ins-1',
      utilisateurId: 'teacher-1',
      classeId: 'class-1',
      role: 'ENSEIGNANT',
      nomUtilisateur: 'Durand',
      prenomUtilisateur: 'Alice',
      emailUtilisateur: 'teacher@classlink.test',
    },
    {
      id: 'ins-2',
      utilisateurId: 'student-1',
      classeId: 'class-1',
      role: 'ETUDIANT',
      nomUtilisateur: 'Martin',
      prenomUtilisateur: 'Bob',
      emailUtilisateur: 'student@classlink.test',
    },
  ];

  const devoirs: Publication[] = [
    {
      id: 'devoir-1',
      classeId: 'class-1',
      auteurId: 'teacher-1',
      nomAuteur: 'Alice Durand',
      type: 'DEVOIR',
      titre: 'TP Angular Signals',
      contenu: 'Implémenter le composant',
      datePublication: '2026-12-01T09:00:00',
      dateLimite: '2026-12-10T23:59:00',
      bareme: 20,
    },
    {
      id: 'devoir-2',
      classeId: 'class-1',
      auteurId: 'teacher-1',
      nomAuteur: 'Alice Durand',
      type: 'DEVOIR',
      titre: 'TP Spring Boot',
      contenu: 'Créer API REST',
      datePublication: '2026-12-01T10:00:00',
      dateLimite: '2026-12-15T23:59:00',
      bareme: 20,
    },
  ];

  let myRemises: Remise[];

  beforeEach(async () => {
    myRemises = [];

    apiSpy = jasmine.createSpyObj<ApiService>('ApiService', [
      'getClasses',
      'getClass',
      'getMembers',
      'getPublications',
      'canAnnounce',
      'canComment',
      'getComments',
      'getSubmissions',
      'getMySubmission',
      'getMySubmissions',
      'submit',
      'getNotifications',
    ]);

    apiSpy.getClasses.and.resolveTo([mockClass]);
    apiSpy.getClass.and.resolveTo(mockClass);
    apiSpy.getMembers.and.resolveTo(mockMembers);
    apiSpy.getPublications.and.resolveTo(devoirs);
    apiSpy.canAnnounce.and.resolveTo({ allowed: false });
    apiSpy.canComment.and.resolveTo({ allowed: true });
    apiSpy.getComments.and.resolveTo([]);
    apiSpy.getSubmissions.and.resolveTo([]);
    apiSpy.getMySubmission.and.callFake(
      async (devoirId: string) => myRemises.find((r) => r.devoirId === devoirId) ?? null,
    );
    apiSpy.getMySubmissions.and.callFake(async () => [...myRemises]);
    apiSpy.submit.and.callFake(async (devoirId: string, texte: string) => {
      const saved: Remise = {
        id: `rem-${devoirId}`,
        devoirId,
        etudiantId: 'student-1',
        nomEtudiant: 'Bob Martin',
        texte,
        dateRemise: '2026-12-01T12:00:00',
      };
      myRemises = [...myRemises.filter((r) => r.devoirId !== devoirId), saved];
      return saved;
    });
    apiSpy.getNotifications.and.resolveTo([]);

    const authStub: Partial<AuthService> = {
      user: signal({ uid: 'student-1' } as never),
      profile: signal<Utilisateur | null>({
        id: 'student-1',
        nom: 'Martin',
        prenom: 'Bob',
        email: 'student@classlink.test',
      }),
      fullName: signal('Bob Martin'),
      photoUrl: signal(null),
    };

    await TestBed.configureTestingModule({
      imports: [HomeComponent, ClassDetailComponent, PublicationCardComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: ApiService, useValue: apiSpy },
        { provide: AuthService, useValue: authStub },
      ],
    }).compileComponents();

    store = TestBed.inject(StoreService);
    await store.refresh();
  });

  it('removes a submitted devoir from Home "À rendre bientôt" list immediately and after refresh', async () => {
    const homeFixture = TestBed.createComponent(HomeComponent);
    const home = homeFixture.componentInstance;
    homeFixture.detectChanges();

    expect(home.upcoming().map((d) => d.id)).toEqual(['devoir-1', 'devoir-2']);

    // Student submits devoir-1 via PublicationCardComponent
    const cardFixture = TestBed.createComponent(PublicationCardComponent);
    cardFixture.componentRef.setInput('pub', devoirs[0]);
    cardFixture.componentRef.setInput('isTeacher', false);
    cardFixture.detectChanges();

    cardFixture.componentInstance.texte = 'Voici mon TP Angular';
    await cardFixture.componentInstance.submit();
    homeFixture.detectChanges();

    expect(home.upcoming().map((d) => d.id)).toEqual(['devoir-2']);

    // Remains removed after full store refresh
    await store.refresh();
    homeFixture.detectChanges();
    expect(home.upcoming().map((d) => d.id)).toEqual(['devoir-2']);
  });

  it('removes a submitted devoir from ClassDetail "À rendre bientôt" list immediately', async () => {
    const detailFixture = TestBed.createComponent(ClassDetailComponent);
    detailFixture.componentRef.setInput('id', 'class-1');
    detailFixture.detectChanges();
    await detailFixture.whenStable();
    detailFixture.detectChanges();

    const detail = detailFixture.componentInstance;
    expect(detail.upcomingAssignments().map((a) => a.id)).toEqual(['devoir-1', 'devoir-2']);

    const saved = await apiSpy.submit('devoir-1', 'Ma remise');
    detail.onSubmitted(saved);
    detailFixture.detectChanges();

    expect(detail.upcomingAssignments().map((a) => a.id)).toEqual(['devoir-2']);
    expect(detail.mySubmissionsByDevoir()['devoir-1']?.texte).toBe('Ma remise');
  });
});
