import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { IconComponent } from '../shared/icon.component';

@Component({
  selector: 'app-login',
  imports: [RouterLink, IconComponent],
  template: `
    <main class="min-h-screen flex items-center justify-center p-4 bg-[#f5f7fb]">
      <section class="card w-full max-w-sm space-y-5">
        <div class="flex items-center gap-2.5">
          <span class="w-9 h-9 rounded-xl bg-[#2454d6] text-white font-extrabold text-lg flex items-center justify-center shadow-xs">
            C
          </span>
          <div>
            <h1 class="text-xl font-extrabold text-[#182033] leading-tight">ClassLink</h1>
            <p class="text-xs text-slate-500">Connectez-vous avec votre compte Google</p>
          </div>
        </div>

        @if (error()) {
          <p class="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
            {{ error() }}
          </p>
        }

        <button type="button" class="btn-light w-full py-2.5 gap-2.5" (click)="google()" [disabled]="busy()">
          @if (busy()) {
            <app-icon name="spinner" [size]="18" />
          } @else {
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
              <path
                fill="#EA4335"
                d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"
              />
              <path
                fill="#FBBC05"
                d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.8-6.1z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.2 0 11.5-2 15.3-5.6l-7.5-5.8c-2 1.4-4.7 2.2-7.8 2.2-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.5 42.6 14.6 48 24 48z"
              />
            </svg>
          }
          <span>{{ busy() ? 'Connexion Google...' : 'Continuer avec Google' }}</span>
        </button>

        <a routerLink="/" class="block text-center text-xs text-slate-400 hover:underline">
          ← Retour à l'accueil
        </a>
      </section>
    </main>
  `,
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  readonly busy = signal(false);
  readonly error = signal('');

  async google(): Promise<void> {
    if (this.busy()) return;
    this.error.set('');
    this.busy.set(true);
    try {
      await this.auth.loginWithGoogle();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}
