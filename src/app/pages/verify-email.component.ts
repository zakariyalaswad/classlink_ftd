import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { IconComponent } from '../shared/icon.component';

export type VerifyEmailViewState =
  | 'checking'
  | 'pending'
  | 'verified'
  | 'already-verified'
  | 'invalid-link'
  | 'error'
  | 'unauthenticated';

const INVALID_LINK_ERRORS = new Set([
  'expired',
  'invalid',
  'invalid-link',
  'expired-action-code',
  'invalid-action-code',
]);

@Component({
  selector: 'app-verify-email',
  imports: [RouterLink, IconComponent],
  template: `
    <main class="min-h-screen flex items-center justify-center p-4 bg-[#f5f7fb]">
      <section class="card w-full max-w-md space-y-4">
        <div class="flex items-center justify-between">
          <a routerLink="/" class="inline-flex items-center gap-2">
            <span class="w-8 h-8 rounded-lg bg-[#2454d6] text-white font-extrabold flex items-center justify-center">C</span>
            <span class="text-xl font-extrabold text-[#182033]">ClassLink</span>
          </a>
          <span class="text-[11px] font-bold uppercase tracking-wider text-[#2454d6] bg-[#eef3ff] px-2.5 py-1 rounded-full">
            Vérification email
          </span>
        </div>

        @switch (state()) {
          @case ('checking') {
            <div class="py-6 flex flex-col items-center text-center gap-3">
              <span class="text-[#2454d6]">
                <app-icon name="spinner" [size]="28" />
              </span>
              <h1 class="text-lg font-extrabold text-[#182033]">Vérification en cours...</h1>
              <p class="text-sm text-slate-500">
                Nous vérifions le statut de votre adresse email auprès de Firebase.
              </p>
            </div>
          }

          @case ('verified') {
            <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-2">
              <div class="flex items-center gap-2 text-emerald-700 font-extrabold text-base">
                <app-icon name="check" [size]="20" />
                <h1>Email vérifié avec succès !</h1>
              </div>
              <p class="text-sm text-emerald-800">
                Votre adresse email
                @if (displayEmail()) {
                  <strong>({{ displayEmail() }})</strong>
                }
                est maintenant confirmée. Vous pouvez accéder à votre espace ClassLink.
              </p>
            </div>

            <div class="space-y-2 pt-1">
              @if (auth.isEmailVerified()) {
                <a routerLink="/home" class="btn w-full">Accéder à mon espace</a>
              } @else {
                <a routerLink="/login" class="btn w-full">Se connecter à ClassLink</a>
              }
            </div>
          }

          @case ('already-verified') {
            <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-2">
              <div class="flex items-center gap-2 text-emerald-700 font-extrabold text-base">
                <app-icon name="check" [size]="20" />
                <h1>Adresse email déjà vérifiée</h1>
              </div>
              <p class="text-sm text-emerald-800">
                Votre adresse email
                @if (displayEmail()) {
                  <strong>({{ displayEmail() }})</strong>
                }
                a déjà été vérifiée.
              </p>
            </div>

            <a routerLink="/home" class="btn w-full">Accéder à mon espace</a>
          }

          @case ('invalid-link') {
            <div class="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-2">
              <h1 class="text-base font-extrabold text-amber-900">Lien de vérification invalide ou expiré</h1>
              <p class="text-sm text-amber-800">
                {{
                  error() ||
                    "Ce lien de vérification est invalide, a déjà été utilisé ou a expiré. Demandez un nouvel email d'activation ou reconnectez-vous."
                }}
              </p>
            </div>

            @if (info()) {
              <p class="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {{ info() }}
              </p>
            }

            @if (auth.isAuthenticated()) {
              <div class="space-y-2">
                <button
                  type="button"
                  class="btn w-full"
                  (click)="checkStatus()"
                  [disabled]="checkingStatus() || resending()"
                >
                  @if (checkingStatus()) {
                    <app-icon name="spinner" [size]="16" />
                  }
                  <span>{{ checkingStatus() ? 'Vérification...' : "J'ai vérifié mon email" }}</span>
                </button>
                <button
                  type="button"
                  class="btn-light w-full"
                  (click)="resend()"
                  [disabled]="resending() || checkingStatus() || auth.resendCooldownSeconds() > 0"
                >
                  @if (resending()) {
                    <app-icon name="spinner" [size]="16" />
                  }
                  <span>{{ resendButtonLabel() }}</span>
                </button>
              </div>
            }

            <a routerLink="/login" class="block text-center text-sm font-semibold text-[#2454d6] hover:underline">
              Retour à la connexion
            </a>
          }

          @case ('error') {
            <div class="rounded-xl bg-red-50 border border-red-200 p-4 space-y-2">
              <h1 class="text-base font-extrabold text-red-800">Erreur lors de la vérification</h1>
              <p class="text-sm text-red-700">
                {{ error() || "Une erreur est survenue lors de la vérification de votre adresse email." }}
              </p>
            </div>

            @if (info()) {
              <p class="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {{ info() }}
              </p>
            }

            @if (auth.isAuthenticated()) {
              <div class="space-y-2">
                <button
                  type="button"
                  class="btn w-full"
                  (click)="checkStatus()"
                  [disabled]="checkingStatus() || resending()"
                >
                  @if (checkingStatus()) {
                    <app-icon name="spinner" [size]="16" />
                  }
                  <span>{{ checkingStatus() ? 'Vérification...' : "J'ai vérifié mon email" }}</span>
                </button>
                <button
                  type="button"
                  class="btn-light w-full"
                  (click)="resend()"
                  [disabled]="resending() || checkingStatus() || auth.resendCooldownSeconds() > 0"
                >
                  @if (resending()) {
                    <app-icon name="spinner" [size]="16" />
                  }
                  <span>{{ resendButtonLabel() }}</span>
                </button>
              </div>
            }

            <a routerLink="/login" class="block text-center text-sm font-semibold text-[#2454d6] hover:underline">
              Retour à la connexion
            </a>
          }

          @case ('pending') {
            <div class="space-y-2">
              <h1 class="text-lg font-extrabold text-[#182033]">Vérifiez votre boîte de réception</h1>
              @if (justRegistered()) {
                <p class="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  Compte créé ! Un email de vérification a été envoyé à
                  <strong>{{ displayEmail() }}</strong>.
                </p>
              } @else {
                <p class="text-sm text-slate-600">
                  Votre adresse email
                  @if (displayEmail()) {
                    <strong>({{ displayEmail() }})</strong>
                  }
                  doit être vérifiée avant d'accéder à ClassLink.
                </p>
              }
              <p class="text-xs text-slate-500">
                Cliquez sur le lien reçu par email (pensez à vérifier votre dossier spam), puis confirmez ci-dessous.
              </p>
            </div>

            @if (info()) {
              <p class="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {{ info() }}
              </p>
            }
            @if (error()) {
              <p class="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {{ error() }}
              </p>
            }

            <div class="space-y-2 pt-1">
              <button
                type="button"
                class="btn w-full"
                (click)="checkStatus()"
                [disabled]="checkingStatus() || resending() || loggingOut()"
              >
                @if (checkingStatus()) {
                  <app-icon name="spinner" [size]="16" />
                }
                <span>{{ checkingStatus() ? 'Vérification...' : "J'ai vérifié mon email" }}</span>
              </button>

              <button
                type="button"
                class="btn-light w-full"
                (click)="resend()"
                [disabled]="resending() || checkingStatus() || loggingOut() || auth.resendCooldownSeconds() > 0"
              >
                @if (resending()) {
                  <app-icon name="spinner" [size]="16" />
                }
                <span>{{ resendButtonLabel() }}</span>
              </button>
            </div>

            <div class="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
              <a routerLink="/login" class="text-[#2454d6] font-semibold hover:underline">
                ← Retour à la connexion
              </a>
              <button
                type="button"
                class="text-slate-500 hover:text-red-600 font-semibold disabled:opacity-50"
                (click)="logout()"
                [disabled]="loggingOut() || checkingStatus() || resending()"
              >
                {{ loggingOut() ? 'Déconnexion...' : 'Se déconnecter' }}
              </button>
            </div>
          }

          @case ('unauthenticated') {
            <div class="space-y-2">
              <h1 class="text-lg font-extrabold text-[#182033]">Connexion requise</h1>
              <p class="text-sm text-slate-600">
                Vous n'êtes pas connecté(e) actuellement. Connectez-vous à votre compte ClassLink pour vérifier votre
                statut ou demander un nouvel email de vérification.
              </p>
            </div>

            <div class="space-y-2 pt-1">
              <a routerLink="/login" class="btn w-full">Retour à la connexion</a>
              <a routerLink="/" class="block text-center text-xs text-slate-400 hover:underline">
                ← Retour à l'accueil
              </a>
            </div>
          }
        }
      </section>
    </main>
  `,
})
export class VerifyEmailComponent implements OnInit {
  readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);

  readonly state = signal<VerifyEmailViewState>('checking');
  readonly error = signal('');
  readonly info = signal('');
  readonly justRegistered = signal(false);
  readonly checkingStatus = signal(false);
  readonly resending = signal(false);
  readonly loggingOut = signal(false);

  readonly displayEmail = computed(() => {
    const raw = this.auth.firebaseUser();
    return raw?.email ?? '';
  });

  readonly resendButtonLabel = computed(() => {
    if (this.resending()) return 'Envoi en cours...';
    const cooldown = this.auth.resendCooldownSeconds();
    if (cooldown > 0) return `Renvoyer dans ${cooldown}s`;
    return "Renvoyer l'email de vérification";
  });

  async ngOnInit(): Promise<void> {
    await this.auth.ready;
    const params = this.route.snapshot.queryParamMap;
    this.justRegistered.set(params.get('registered') === '1');

    const errorParam = (params.get('error') ?? '').trim().toLowerCase();
    if (errorParam) {
      if (INVALID_LINK_ERRORS.has(errorParam)) {
        this.state.set('invalid-link');
      } else {
        this.error.set(params.get('message') ?? 'La vérification de votre email a échoué.');
        this.state.set('error');
      }
      return;
    }

    const mode = params.get('mode');
    const source = params.get('source');

    if (mode === 'verifyEmail' && !params.get('oobCode')) {
      if (this.auth.isAuthenticated()) {
        await this.evaluateCallbackStatus();
      } else {
        this.state.set('invalid-link');
      }
      return;
    }

    if (source === 'firebase') {
      if (this.auth.isAuthenticated()) {
        await this.evaluateCallbackStatus();
      } else {
        // Firebase's hosted action handler (/ __/auth/action) only redirects to continueUrl after
        // successfully applying the out-of-band verification code. If the user opened the link in
        // another browser without an active local session, show success and ask them to sign in.
        this.state.set('verified');
      }
      return;
    }

    if (this.auth.isEmailVerified()) {
      this.state.set('already-verified');
    } else if (this.auth.isUnverifiedAuthenticated()) {
      this.state.set('pending');
    } else {
      this.state.set('unauthenticated');
    }
  }

  private async evaluateCallbackStatus(): Promise<void> {
    try {
      const result = await this.auth.refreshVerificationStatus();
      if (result.verified) {
        this.state.set('verified');
      } else {
        this.error.set(
          "Votre adresse email n'est pas encore reconnue comme vérifiée. Si le lien a expiré, demandez un nouvel email ci-dessous.",
        );
        this.state.set('invalid-link');
      }
    } catch (e) {
      this.error.set((e as Error).message);
      this.state.set('error');
    }
  }

  async checkStatus(): Promise<void> {
    if (this.checkingStatus() || this.resending()) return;
    this.error.set('');
    this.info.set('');
    this.checkingStatus.set(true);
    try {
      const result = await this.auth.refreshVerificationStatus();
      if (!result.authenticated) {
        this.state.set('unauthenticated');
      } else if (result.verified) {
        this.state.set('verified');
      } else {
        this.error.set(
          "Votre adresse email n'est pas encore vérifiée. Cliquez sur le lien reçu par email puis réessayez.",
        );
      }
    } catch (e) {
      this.error.set((e as Error).message);
      if (!this.auth.isAuthenticated()) {
        this.state.set('unauthenticated');
      }
    } finally {
      this.checkingStatus.set(false);
    }
  }

  async resend(): Promise<void> {
    if (this.resending() || this.checkingStatus() || this.auth.resendCooldownSeconds() > 0) return;
    this.error.set('');
    this.info.set('');
    this.resending.set(true);
    try {
      const result = await this.auth.resendVerification();
      if (result.status === 'already-verified') {
        this.state.set('already-verified');
      } else {
        this.info.set(
          `Un nouvel email de vérification a été envoyé${result.email ? ' à ' + result.email : ''}.`,
        );
      }
    } catch (e) {
      this.error.set((e as Error).message);
      if (!this.auth.isAuthenticated()) {
        this.state.set('unauthenticated');
      }
    } finally {
      this.resending.set(false);
    }
  }

  async logout(): Promise<void> {
    if (this.loggingOut()) return;
    this.loggingOut.set(true);
    try {
      await this.auth.logout('/login');
    } finally {
      this.loggingOut.set(false);
    }
  }
}
