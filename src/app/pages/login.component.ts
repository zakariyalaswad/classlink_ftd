import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService, EmailNotVerifiedError } from '../core/auth.service';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IconComponent } from '../shared/icon.component';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

@Component({
  selector: 'app-login',
  imports: [FormsModule, RouterLink, IconComponent],
  template: `
    <main class="min-h-screen flex items-center justify-center p-4">
      <form (ngSubmit)="submit()" class="card w-full max-w-sm space-y-3" novalidate>
        <h1 class="text-2xl font-extrabold text-blue-700">ClassLink</h1>
        <p class="text-sm text-slate-500">
          @if (mode() === 'login') {
            Connectez-vous à votre espace
          } @else if (mode() === 'signup') {
            Créez votre compte
          } @else {
            Réinitialisez votre mot de passe
          }
        </p>
        @if (mode() === 'signup') {
          <input name="prenom" [(ngModel)]="prenom" [disabled]="busy()" placeholder="Prénom" class="input" required maxlength="50" autocomplete="given-name" />
          <input name="nom" [(ngModel)]="nom" [disabled]="busy()" placeholder="Nom" class="input" required maxlength="50" autocomplete="family-name" />
        }
        <input name="email" type="email" [(ngModel)]="email" [disabled]="busy()" placeholder="Email" class="input" required autocomplete="email" />
        @if (mode() !== 'forgot') {
          <input
            name="pwd"
            type="password"
            [(ngModel)]="password"
            [disabled]="busy()"
            placeholder="Mot de passe"
            class="input"
            required
            minlength="6"
            [attr.autocomplete]="mode() === 'login' ? 'current-password' : 'new-password'"
          />
        }
        @if (mode() === 'signup') {
          <input
            name="pwd2"
            type="password"
            [(ngModel)]="confirmPassword"
            [disabled]="busy()"
            placeholder="Confirmer le mot de passe"
            class="input"
            required
            autocomplete="new-password"
          />
        }
        @if (info()) {
          <p class="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{{ info() }}</p>
        }
        @if (error()) { <p class="text-sm text-red-600">{{ error() }}</p> }
        @if (canResend()) {
          <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
            <button
              type="button"
              class="btn-light w-full text-xs"
              (click)="resend()"
              [disabled]="busy() || auth.resendCooldownSeconds() > 0"
            >
              @if (resending()) {
                <app-icon name="spinner" [size]="14" />
              }
              <span>{{ resendLabel() }}</span>
            </button>
            <a routerLink="/verify-email" class="block text-center text-xs font-semibold text-blue-700 hover:underline">
              Ouvrir la page de vérification
            </a>
          </div>
        }
        <button type="submit" class="btn w-full" [disabled]="busy()">
          @if (formBusy()) {
            <app-icon name="spinner" [size]="16" />
          }
          <span>
            @if (mode() === 'login') {
              {{ formBusy() ? 'Connexion...' : 'Se connecter' }}
            } @else if (mode() === 'signup') {
              {{ formBusy() ? 'Inscription...' : "S'inscrire" }}
            } @else {
              {{ formBusy() ? 'Envoi en cours...' : "Envoyer l'email de réinitialisation" }}
            }
          </span>
        </button>
        @if (mode() === 'login') {
          <button
            type="button"
            class="text-xs text-slate-500 hover:underline disabled:opacity-50 w-full"
            (click)="openForgotMode()"
            [disabled]="busy()"
          >
            Mot de passe oublié ?
          </button>
        }
        @if (mode() === 'forgot') {
          <button
            type="button"
            class="text-sm text-blue-700 hover:underline disabled:opacity-50 w-full"
            (click)="backToLogin()"
            [disabled]="busy()"
          >
            ← Retour à la connexion
          </button>
        } @else {
          <div class="flex items-center gap-2 text-xs text-slate-400"><hr class="flex-1" />ou<hr class="flex-1" /></div>
          <button type="button" class="btn-light w-full gap-2" (click)="google()" [disabled]="busy()">
            @if (googleBusy()) {
              <app-icon name="spinner" [size]="16" />
            } @else {
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.2 0 11.5-2 15.3-5.6l-7.5-5.8c-2 1.4-4.7 2.2-7.8 2.2-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.5 42.6 14.6 48 24 48z"/></svg>
            }
            <span>{{ googleBusy() ? 'Connexion Google...' : 'Continuer avec Google' }}</span>
          </button>
          <button
            type="button"
            class="text-sm text-blue-700 hover:underline disabled:opacity-50 disabled:cursor-not-allowed w-full"
            (click)="toggle()"
            [disabled]="busy()"
          >
            {{ mode() === 'login' ? 'Pas de compte ? Inscription' : 'Déjà inscrit ? Connexion' }}
          </button>
        }
        <a routerLink="/" class="block text-center text-xs text-slate-400 hover:underline">← Retour à l'accueil</a>
      </form>
    </main>
  `,
})
export class LoginComponent {
  readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  mode = signal<'login' | 'signup' | 'forgot'>(
    this.route.snapshot.queryParamMap.get('mode') === 'signup' ? 'signup' : 'login',
  );
  formBusy = signal(false);
  googleBusy = signal(false);
  resending = signal(false);
  busy = computed(() => this.formBusy() || this.googleBusy() || this.resending());
  resendLabel = computed(() => {
    if (this.resending()) return 'Envoi en cours...';
    const cooldown = this.auth.resendCooldownSeconds();
    if (cooldown > 0) return `Renvoyer dans ${cooldown}s`;
    return "Renvoyer l'email de vérification";
  });
  error = signal('');
  info = signal('');
  canResend = signal(false);
  email = '';
  password = '';
  confirmPassword = '';
  nom = '';
  prenom = '';

  async google(): Promise<void> {
    if (this.busy()) return;
    this.resetMessages();
    this.googleBusy.set(true);
    try {
      await this.auth.loginWithGoogle();
    } catch (e) {
      this.error.set((e as Error).message);
      this.canResend.set(e instanceof EmailNotVerifiedError);
    } finally {
      this.googleBusy.set(false);
    }
  }

  toggle(): void {
    if (this.busy()) return;
    this.mode.update((m) => (m === 'login' ? 'signup' : 'login'));
    this.resetMessages();
    this.confirmPassword = '';
  }

  openForgotMode(): void {
    if (this.busy()) return;
    this.resetMessages();
    this.password = '';
    this.confirmPassword = '';
    this.mode.set('forgot');
  }

  backToLogin(): void {
    if (this.busy()) return;
    this.resetMessages();
    this.mode.set('login');
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    if (this.mode() === 'forgot') {
      await this.forgotPassword();
      return;
    }
    this.resetMessages();
    const email = this.email.trim();
    if (!email || !EMAIL_RE.test(email)) {
      this.error.set('Adresse email invalide.');
      return;
    }
    if (!this.password) {
      this.error.set('Le mot de passe est requis.');
      return;
    }
    if (this.mode() === 'signup') {
      if (!this.nom.trim() || !this.prenom.trim()) {
        this.error.set('Nom et prénom requis.');
        return;
      }
      if (this.password.length < 6) {
        this.error.set('Mot de passe trop faible (6 caractères minimum).');
        return;
      }
      if (this.password !== this.confirmPassword) {
        this.error.set('Les mots de passe ne correspondent pas.');
        return;
      }
    }
    this.formBusy.set(true);
    try {
      if (this.mode() === 'login') {
        await this.auth.login(email, this.password);
      } else {
        await this.auth.signup(this.prenom.trim(), this.nom.trim(), email, this.password);
        this.password = this.confirmPassword = '';
        await this.router.navigate(['/verify-email'], { queryParams: { registered: '1' } });
      }
    } catch (e) {
      this.error.set((e as Error).message);
      this.canResend.set(e instanceof EmailNotVerifiedError);
    } finally {
      this.formBusy.set(false);
    }
  }

  async resend(): Promise<void> {
    if (this.busy() || this.auth.resendCooldownSeconds() > 0) return;
    this.resending.set(true);
    try {
      const result = await this.auth.resendVerification();
      this.error.set('');
      if (result.status === 'already-verified') {
        this.canResend.set(false);
        this.info.set('Votre adresse email est déjà vérifiée. Redirection en cours...');
        await this.router.navigateByUrl('/home');
        return;
      }
      this.info.set(
        `Un nouvel email de vérification a été envoyé${result.email ? ' à ' + result.email : ''}.`,
      );
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.resending.set(false);
    }
  }

  async forgotPassword(): Promise<void> {
    if (this.busy()) return;
    this.resetMessages();
    const email = this.email.trim();
    if (!email || !EMAIL_RE.test(email)) {
      this.error.set('Saisissez une adresse email valide pour réinitialiser le mot de passe.');
      return;
    }
    this.formBusy.set(true);
    try {
      await this.auth.resetPassword(email);
      this.info.set(
        `Si un compte existe pour ${email}, un email de réinitialisation a été envoyé (vérifiez aussi les spams).`,
      );
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.formBusy.set(false);
    }
  }

  private resetMessages(): void {
    this.error.set('');
    this.info.set('');
    this.canResend.set(false);
  }
}
