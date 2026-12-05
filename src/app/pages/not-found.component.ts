import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';

@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  template: `
    <main class="min-h-screen flex items-center justify-center p-4 bg-[#f5f7fb]">
      <section class="card w-full max-w-md text-center space-y-4">
        <p class="text-xs font-extrabold uppercase tracking-wider text-[#2454d6]">Erreur 404</p>
        <h1 class="text-2xl font-extrabold text-[#182033]">Page introuvable</h1>
        <p class="text-sm text-slate-600">
          La page demandée n'existe pas ou l'URL est incomplète.
        </p>
        <div class="flex flex-col gap-2 pt-2">
          @if (auth.isEmailVerified()) {
            <a routerLink="/home" class="btn w-full">Retour à mes classes</a>
          } @else if (auth.isUnverifiedAuthenticated()) {
            <a routerLink="/verify-email" class="btn w-full">Vérifier mon email</a>
          } @else {
            <a routerLink="/login" class="btn w-full">Se connecter</a>
          }
          <a routerLink="/" class="text-xs text-slate-400 hover:underline">← Retour à l'accueil</a>
        </div>
      </section>
    </main>
  `,
})
export class NotFoundComponent {
  readonly auth = inject(AuthService);
}
