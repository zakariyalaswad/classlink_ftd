import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

// inject() must run synchronously, before any await.
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ready;
  if (auth.isEmailVerified()) return true;
  if (auth.isUnverifiedAuthenticated()) return router.createUrlTree(['/verify-email']);
  return router.createUrlTree(['/login']);
};

export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ready;
  return auth.isEmailVerified() ? router.createUrlTree(['/home']) : true;
};